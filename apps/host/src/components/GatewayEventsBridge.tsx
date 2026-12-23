import {useEffect} from 'react';
import {checkGateway, jobUpdated, selectGatewayTarget, useAppDispatch, useAppSelector} from '@threed/store';
import type {GatewayPort} from '@threed/store';

/**
 * Keeps one WebSocket to the Mac while paired and turns job events into Redux
 * actions — so the Home build panel and the Gallery mini app update live.
 */
export function GatewayEventsBridge({gateway}: {gateway: GatewayPort}) {
  const dispatch = useAppDispatch();
  const target = useAppSelector(selectGatewayTarget);
  const baseUrl = target?.baseUrl;
  const token = target?.token;
  useEffect(() => {
    if (!baseUrl || !token) return;
    return gateway.subscribe({baseUrl, token}, event => {
      if (event.type === 'job') dispatch(jobUpdated(event.job));
      // Removed on the Mac: the check confirms it and tells the user to pair again.
      else if (event.type === 'unpaired') void dispatch(checkGateway());
    });
  }, [baseUrl, token, dispatch, gateway]);
  return null;
}
