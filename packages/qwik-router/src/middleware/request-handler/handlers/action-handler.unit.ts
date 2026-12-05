import { _deserialize } from '@qwik.dev/core/internal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestEvSharedActionId } from '../request-event-core';
import { IsQAction, QActionId } from '../request-path';
import { RedirectMessage } from '../redirect-handler';
import { actionsMiddleware } from '../resolve-request-handlers-core';
import { actionHandler } from './action-handler';

const previousStrictLoaders = globalThis.__STRICT_LOADERS__;

afterEach(() => {
  globalThis.__STRICT_LOADERS__ = previousStrictLoaders;
  vi.restoreAllMocks();
});

const createAction = (invalidate?: string[]) =>
  ({
    __brand: 'server_action',
    __id: 'action-a',
    __validators: undefined,
    __invalidate: invalidate,
    __qrl: {
      getHash: () => 'action-a',
      call: vi.fn(async (_event: unknown, data: unknown) => ({ ok: data })),
    },
  }) as any;

const createActionRequest = () => {
  const sent = {
    status: undefined as number | undefined,
    body: undefined as string | undefined,
  };
  let currentStatus = 200;
  const request = new Request('http://localhost/test/?qaction=action-a', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
    },
  });
  const requestEv = {
    sharedMap: new Map<string, unknown>([
      [IsQAction, true],
      [QActionId, 'action-a'],
    ]),
    request,
    method: 'POST',
    headers: new Headers(),
    headersSent: false,
    exited: false,
    parseBody: vi.fn(async () => ({ name: 'Ada' })),
    fail: vi.fn((statusCode: number, data: Record<string, unknown>) => {
      currentStatus = statusCode;
      return { failed: true, status: statusCode, ...data };
    }),
    status: vi.fn((statusCode?: number) => {
      if (typeof statusCode === 'number') {
        currentStatus = statusCode;
        return statusCode;
      }
      return currentStatus;
    }),
    json: vi.fn((statusCode: number, data: unknown) => {
      sent.status = statusCode;
      sent.body = JSON.stringify(data);
    }),
    send: vi.fn((statusCode: number, body: string) => {
      sent.status = statusCode;
      sent.body = body;
    }),
  };
  return { requestEv, sent };
};

const createPageActionRequest = (accept = 'text/html') => {
  let currentStatus = 200;
  const headers = new Headers();
  const requestEv = {
    sharedMap: new Map<string, unknown>([
      [IsQAction, true],
      [QActionId, 'action-a'],
    ]),
    request: new Request('http://localhost/test/?qaction=action-a', {
      method: 'POST',
      headers: {
        Accept: accept,
        'Content-Type': 'application/json',
      },
    }),
    query: new URLSearchParams('qaction=action-a'),
    method: 'POST',
    headers,
    headersSent: false,
    exited: false,
    parseBody: vi.fn(async () => ({ name: 'Ada' })),
    fail: vi.fn((statusCode: number, data: Record<string, unknown>) => {
      currentStatus = statusCode;
      return { failed: true, status: statusCode, ...data };
    }),
    status: vi.fn((statusCode?: number) => {
      if (typeof statusCode === 'number') {
        currentStatus = statusCode;
      }
      return currentStatus;
    }),
    error: vi.fn((statusCode: number, data: unknown) => ({
      status: statusCode,
      data,
    })),
    redirect: vi.fn((statusCode: number, url: string) => {
      currentStatus = statusCode;
      headers.set('Location', url);
      return new RedirectMessage();
    }),
    exit: vi.fn(),
  };
  return requestEv;
};

describe('actionHandler', () => {
  it('returns only the action result when loaders should all invalidate on the client', async () => {
    globalThis.__STRICT_LOADERS__ = false;
    const { requestEv, sent } = createActionRequest();

    await actionHandler([createAction()])(requestEv as any);

    const response = await _deserialize<Record<string, unknown>>(sent.body!);
    expect(sent.status).toBe(200);
    expect(response).toEqual({ result: { ok: { name: 'Ada' } } });
    expect(response).not.toHaveProperty('loaders');
    expect(response).not.toHaveProperty('loaderHashes');
    expect(requestEv.sharedMap.get(RequestEvSharedActionId)).toBe('action-a');
  });

  it('returns explicit loader hashes without loader values', async () => {
    globalThis.__STRICT_LOADERS__ = false;
    const { requestEv, sent } = createActionRequest();

    await actionHandler([createAction(['loader-a', 'loader-b'])])(requestEv as any);

    const response = await _deserialize<Record<string, unknown>>(sent.body!);
    expect(response).toEqual({
      result: { ok: { name: 'Ada' } },
      loaderHashes: ['loader-a', 'loader-b'],
    });
    expect(response).not.toHaveProperty('loaders');
  });

  it('returns empty loader hashes for strict mode actions without explicit invalidate', async () => {
    globalThis.__STRICT_LOADERS__ = true;
    const { requestEv, sent } = createActionRequest();

    await actionHandler([createAction()])(requestEv as any);

    const response = await _deserialize<Record<string, unknown>>(sent.body!);
    expect(response).toEqual({
      result: { ok: { name: 'Ada' } },
      loaderHashes: [],
    });
    expect(response).not.toHaveProperty('loaders');
  });

  it('reflects validator failure status in HTTP response', async () => {
    globalThis.__STRICT_LOADERS__ = false;
    const { requestEv, sent } = createActionRequest();

    const action = {
      ...createAction(),
      __validators: [
        {
          validate: vi.fn(async () => ({
            success: false,
            status: 422,
            error: { field: 'name', message: 'too short' },
          })),
        },
      ],
    } as any;

    await actionHandler([action])(requestEv as any);

    expect(sent.status).toBe(422);
    const response = await _deserialize<Record<string, unknown>>(sent.body!);
    expect(response.result).toMatchObject({ failed: true, status: 422 });
  });

  it('reflects fail() status called from action QRL in HTTP response', async () => {
    globalThis.__STRICT_LOADERS__ = false;
    const { requestEv, sent } = createActionRequest();

    const action = {
      __brand: 'server_action',
      __id: 'action-a',
      __validators: undefined,
      __invalidate: undefined,
      __qrl: {
        getHash: () => 'action-a',
        // First arg is requestEv, second is parsed body data
        call: vi.fn(async (ev: any) => ev.fail(500, { msg: 'something went wrong' })),
      },
    } as any;

    await actionHandler([action])(requestEv as any);

    expect(sent.status).toBe(500);
    const response = await _deserialize<Record<string, unknown>>(sent.body!);
    expect(response.result).toMatchObject({ failed: true, msg: 'something went wrong' });
  });

  it('returns 404 for an action that is not part of the route', async () => {
    const { requestEv, sent } = createActionRequest();

    await actionHandler([])(requestEv as any);

    expect(sent.status).toBe(404);
    expect(JSON.parse(sent.body!)).toEqual({ error: 'Action not found' });
  });
});

describe('actionsMiddleware', () => {
  it('uses the same action execution as the JSON endpoint', async () => {
    const requestEv = createPageActionRequest();
    const action = createAction();

    await actionsMiddleware([action])(requestEv as any);

    expect(action.__qrl.call).toHaveBeenCalledOnce();
    expect(requestEv.sharedMap.get(RequestEvSharedActionId)).toBe('action-a');
    expect(requestEv.sharedMap.get('@actionResult')).toEqual({ ok: { name: 'Ada' } });
    expect(requestEv.status()).toBe(200);
  });

  it('throws the same 404 for an action that is not part of the route', async () => {
    const requestEv = createPageActionRequest();

    await expect(actionsMiddleware([])(requestEv as any)).rejects.toMatchObject({
      status: 404,
      data: 'Action not found',
    });
  });

  it('handles a redirect even when the action discards the returned signal', async () => {
    const requestEv = createPageActionRequest();
    const action = {
      ...createAction(),
      __qrl: {
        getHash: () => 'action-a',
        call: vi.fn(async (ev: any) => {
          ev.redirect(302, '/next/');
        }),
      },
    } as any;

    await expect(actionsMiddleware([action])(requestEv as any)).rejects.toBeInstanceOf(
      RedirectMessage
    );
    expect(requestEv.headers.get('Location')).toBe('/next/');
    expect(requestEv.status()).toBe(302);
  });
});
