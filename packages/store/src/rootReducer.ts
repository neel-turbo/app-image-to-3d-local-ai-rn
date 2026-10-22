import {combineSlices} from '@reduxjs/toolkit';
import {captureSlice} from './slices/capture';
import {connectionSlice} from './slices/connection';
import {otaSlice} from './slices/ota';
import {userSlice} from './slices/user';

/**
 * Slices that mini apps inject at runtime (code splitting for state).
 * A mini app augments this interface, e.g. in apps/gallery:
 *
 *   declare module '@threed/store' {
 *     interface LazyLoadedSlices { gallery: GalleryState }
 *   }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface LazyLoadedSlices {}

export const rootReducer = combineSlices(userSlice, connectionSlice, captureSlice, otaSlice).withLazyLoadedSlices<LazyLoadedSlices>();

export type RootState = ReturnType<typeof rootReducer>;
