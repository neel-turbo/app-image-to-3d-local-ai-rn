import type {Middleware, UnknownAction} from '@reduxjs/toolkit';
import type {AnalyticsParams, AnalyticsPort} from '@threed/store';

export type ActionEventMapper = (action: UnknownAction) => {event: string; params?: AnalyticsParams} | null;

/**
 * Default mapping from Redux actions to analytics events. Only business
 * milestones are tracked (not every keystroke), and no PII is attached.
 */
export const defaultActionEventMapper: ActionEventMapper = action => {
  const p = (action as {payload?: any}).payload;
  switch (action.type) {
    case 'capture/captureModeChanged':
      return {event: 'capture_mode_changed', params: {mode: p}};
    case 'capture/shotAnalyzed':
      return {event: 'shot_analyzed', params: {issue: p?.metrics?.issue, quality: round(p?.metrics?.quality), overlap: p?.comparison?.advice}};
    case 'capture/uploadStarted':
      return {event: 'capture_upload_started'};
    case 'capture/jobUpdated':
      return p?.state === 'succeeded' || p?.state === 'failed'
        ? {event: `model_build_${p.state}`, params: {kind: p.kind}}
        : null;
    case 'capture/assistReceived':
      return {event: 'ai_assist_received', params: {friendly: p?.photogrammetryFriendly, model: p?.model, mode: p?.mode, suitability: p?.suitability, issues: p?.issues?.length}};
    case 'ota/remoteFailed':
      return {event: 'miniapp_load_failed', params: {app: p?.app, version: p?.version}};
    case 'ota/remoteLoaded':
      return {event: 'miniapp_loaded', params: {app: p?.app}};
    case 'user/nameChanged':
      return {event: 'profile_name_updated'};
    default:
      return null;
  }
};

function round(n: unknown): number | undefined {
  return typeof n === 'number' ? Math.round(n * 100) / 100 : undefined;
}

export function createAnalyticsMiddleware(analytics: AnalyticsPort, mapper: ActionEventMapper = defaultActionEventMapper): Middleware {
  return () => next => action => {
    const result = next(action);
    try {
      const mapped = mapper(action as UnknownAction);
      if (mapped) analytics.track(mapped.event, mapped.params);
    } catch {
      // never let tracking break a dispatch
    }
    return result;
  };
}
