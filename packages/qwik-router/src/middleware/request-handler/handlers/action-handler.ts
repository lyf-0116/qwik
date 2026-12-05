import { _verifySerializable, isDev } from '@qwik.dev/core/internal';
import { _serialize } from '@qwik.dev/core/internal/serializer';
import type {
  ActionInternal,
  DataValidator,
  JSONObject,
  RequestEvent,
  RequestHandler,
  ValidatorReturn,
} from '../../../runtime/src/types';
import { RedirectMessage } from '../redirect-handler';
import { RequestEvSharedActionId, type RequestEventInternal } from '../request-event-core';
import { IsQAction, QActionId } from '../request-path';
import { throwIfControlFlowSignal } from '../server-error';
import type { QRL } from '@qwik.dev/core';
import type { RequestEventBase } from '../types';
import { QACTION_KEY } from '../../../runtime/src/constants';

/**
 * Handler for action requests (`?qaction={actionId}`).
 *
 * When the request has `Accept: application/json`, returns the action result as JSON. Otherwise,
 * falls through to let the page render (progressive enhancement for forms).
 *
 * If the action has no `invalidate` list, the client invalidates all current route loaders unless
 * strict loaders mode treats it as `invalidate: []`. If `invalidate` is specified, only those
 * loader hashes are sent for the client to re-fetch.
 */
export function actionHandler(routeActions: ActionInternal[]): RequestHandler {
  return async (requestEvent: RequestEvent) => {
    const requestEv = requestEvent as RequestEventInternal;

    if (!requestEv.sharedMap.has(IsQAction)) {
      return;
    }

    // Only intercept when the client accepts JSON (fetch-based submissions).
    // Otherwise, fall through to let actionsMiddleware handle it for page renders
    // (progressive enhancement for forms).
    if (!requestEv.request.headers.get('accept')?.includes('application/json')) {
      return;
    }

    if (requestEv.headersSent || requestEv.exited) {
      return;
    }

    const method = requestEv.method;
    const devMode = isDev;

    if (devMode && method === 'GET') {
      console.warn(
        'Seems like you are submitting a Qwik Action via GET request. Qwik Actions should be submitted via POST request.\nMake sure your <form> has method="POST" attribute, like this: <form method="POST">'
      );
    }

    if (method !== 'POST') {
      return;
    }

    const execution = await runRouteAction(routeActions, requestEv);
    if (!execution) {
      requestEv.json(404, { error: 'Action not found' });
      return;
    }

    const responseData: Record<string, unknown> = {
      result: execution.result,
    };

    if (execution.action.__invalidate) {
      // Action specifies which loaders to invalidate — send only hashes, client re-fetches
      responseData.loaderHashes = execution.action.__invalidate;
    } else if (globalThis.__STRICT_LOADERS__) {
      // Strict mode treats omitted invalidate as invalidate: [].
      responseData.loaderHashes = [];
    }

    const serialized = await _serialize(responseData);
    requestEv.headers.set('Content-Type', 'application/json; charset=utf-8');
    requestEv.send(requestEv.status(), serialized);
  };
}

export async function runRouteAction(
  routeActions: ActionInternal[],
  requestEvent: RequestEvent
): Promise<{ action: ActionInternal; result: unknown } | undefined> {
  const requestEv = requestEvent as RequestEventInternal;
  const actionId =
    (requestEv.sharedMap.get(QActionId) as string | undefined) ?? requestEv.query.get(QACTION_KEY);
  if (!actionId) {
    return;
  }

  const serverActionsMap = globalThis._qwikActionsMap as Map<string, ActionInternal> | undefined;
  const action =
    routeActions.find((routeAction) => routeAction.__id === actionId) ??
    serverActionsMap?.get(actionId);
  if (!action) {
    return;
  }

  requestEv.sharedMap.set(RequestEvSharedActionId, actionId);
  const data = await requestEv.parseBody();
  if (!data || typeof data !== 'object') {
    throw new Error(`Expected request data for the action id ${actionId} to be an object`);
  }

  const validation = await runValidators(requestEv, action.__validators, data);
  let actionResult: unknown;
  if (!validation.success) {
    actionResult = requestEv.fail(validation.status ?? 500, validation.error);
  } else {
    const actionResolved = isDev
      ? await measure(requestEv, action.__qrl.getHash(), () =>
          action.__qrl.call(requestEv, validation.data as JSONObject, requestEv)
        )
      : await action.__qrl.call(requestEv, validation.data as JSONObject, requestEv);
    throwIfControlFlowSignal(actionResolved);
    if (isDev) {
      verifySerializable(actionResolved, action.__qrl);
    }
    actionResult = actionResolved;
  }
  // A discarded redirect signal still owns the response through its Location header.
  if (requestEv.headers.has('Location')) {
    throw new RedirectMessage();
  }
  requestEv.sharedMap.set('@actionResult', actionResult);
  return { action, result: actionResult };
}

async function runValidators(
  requestEv: RequestEvent,
  validators: DataValidator[] | undefined,
  data: unknown
) {
  let lastResult: ValidatorReturn = { success: true, data };
  if (validators) {
    for (const validator of validators) {
      if (isDev) {
        lastResult = await measure(requestEv, `validator$`, () =>
          validator.validate(requestEv, data)
        );
      } else {
        lastResult = await validator.validate(requestEv, data);
      }
      if (!lastResult.success) {
        return lastResult;
      } else {
        data = lastResult.data;
      }
    }
  }
  return lastResult;
}

function verifySerializable(data: any, qrl: QRL) {
  try {
    _verifySerializable(data, undefined);
  } catch (e: any) {
    if (e instanceof Error && qrl.dev) {
      (e as any).loc = qrl.dev;
    }
    throw e;
  }
}

async function measure<T>(
  requestEv: RequestEventBase,
  name: string,
  fn: () => T
): Promise<Awaited<T>> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    const duration = performance.now() - start;
    let measurements = requestEv.sharedMap.get('@serverTiming');
    if (!measurements) {
      requestEv.sharedMap.set('@serverTiming', (measurements = []));
    }
    measurements.push([name, duration]);
  }
}
