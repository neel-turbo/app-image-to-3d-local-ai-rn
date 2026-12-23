import {createSlice, type PayloadAction, type ThunkAction, type UnknownAction} from '@reduxjs/toolkit';
import {Share as CoreShare} from 'react-native';
import type {ModelSummary} from '@threed/contracts';
import {
  createAppAsyncThunk,
  rootReducer,
  selectGatewayTarget,
  type AppServices,
  type RootState,
  type ShareOutcome,
  type SharePort,
} from '@threed/store';

export interface GalleryState {
  models: ModelSummary[];
  status: 'idle' | 'loading' | 'loaded' | 'failed';
  error: string | null;
  lastLoadedAt: string | null;
  deleting: string | null;
  /** The share in progress, and the last result line shown under the Share buttons. */
  sharing: {id: string; kind: ShareKind} | null;
  shareNotice: {id: string; tone: 'success' | 'danger'; text: string} | null;
}

/** Ways to share a model: the 3D file (GLB for anything, USDZ for iPhone AR), a picture, a link. */
export type ShareKind = 'glb' | 'usdz' | 'image' | 'link';

declare module '@threed/store' {
  interface LazyLoadedSlices {
    gallery: GalleryState;
  }
}

const initialState: GalleryState = {
  models: [],
  status: 'idle',
  error: null,
  lastLoadedAt: null,
  deleting: null,
  sharing: null,
  shareNotice: null,
};

export const fetchModels = createAppAsyncThunk('gallery/fetchModels', async (_: void, {getState, extra, rejectWithValue}) => {
  const target = selectGatewayTarget(getState());
  if (!target?.token) return rejectWithValue('Pair with your Mac in Profile to see your models.');
  try {
    return await extra.gateway.listModels(target);
  } catch (e) {
    return rejectWithValue(e instanceof Error ? e.message : String(e));
  }
});

export const deleteModel = createAppAsyncThunk('gallery/deleteModel', async (id: string, {getState, extra, rejectWithValue}) => {
  const target = selectGatewayTarget(getState());
  if (!target?.token) return rejectWithValue('Not paired');
  try {
    await extra.gateway.deleteModel(target, id);
    extra.analytics.track('model_deleted');
    return id;
  } catch (e) {
    return rejectWithValue(e instanceof Error ? e.message : String(e));
  }
});

/** The shell's connection to the Mac, for the screens that show images and the 3D page. */
export const galleryGateway = (): ThunkAction<AppServices['gateway'], RootState, AppServices, UnknownAction> => (_dispatch, _getState, extra) => extra.gateway;

/**
 * What this phone can share for a model. Shells older than 1.1 have no native
 * share module (no files/pictures) and their gateway client can't make links;
 * this OTA mini app adapts instead of crashing.
 */
export const shareKindsFor =
  (model: ModelSummary): ThunkAction<ShareKind[], RootState, AppServices, UnknownAction> =>
  (_dispatch, _getState, extra) => {
    const kinds: ShareKind[] = [];
    if (extra.share?.canShareFiles) {
      if (model.files.glb) kinds.push('glb');
      if (model.files.usdz) kinds.push('usdz');
      kinds.push('image');
    }
    if (typeof extra.gateway.createShareLink === 'function') kinds.push('link');
    return kinds;
  };

const SHARE_LINK_HOURS = 24;
const safeName = (title: string) =>
  title
    .replace(/[^\p{L}\p{N} _.-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'model';

/** Old shells: React Native's own Share can still send text (the link). */
const coreShare: Pick<SharePort, 'shareLink'> = {
  async shareLink({title, message, url}) {
    const r = await CoreShare.share({title, message: `${message}\n${url}`, url}, {subject: title, dialogTitle: title});
    return r.action === CoreShare.dismissedAction ? 'dismissed' : 'shared';
  },
};

export const shareModel = createAppAsyncThunk(
  'gallery/shareModel',
  async (
    {id, kind, image}: {id: string; kind: ShareKind; /** base64 PNG of the current view (kind 'image') */ image?: string},
    {getState, extra, rejectWithValue},
  ) => {
    const target = selectGatewayTarget(getState());
    const model = selectModelById(getState(), id);
    if (!target?.token || !model) return rejectWithValue('Pair with your Mac in Profile first.');
    const name = safeName(model.title);
    const title = `${model.title} — 3D model`;
    try {
      let result: ShareOutcome;
      if (kind === 'link') {
        if (!extra.gateway.createShareLink) return rejectWithValue('Update the app to share links.');
        const link = await extra.gateway.createShareLink(target, id, SHARE_LINK_HOURS);
        const until = new Date(link.expiresAt).toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'});
        const message = `${model.title}: a 3D model you can turn around in your browser. Open it on the same Wi-Fi as my Mac (works until ${until}).`;
        result = await (extra.share ?? coreShare).shareLink({title, message, url: link.url});
      } else {
        const share = extra.share;
        if (!share?.canShareFiles) return rejectWithValue('Update the app to share files.');
        if (kind === 'image') {
          if (!image) return rejectWithValue('The 3D view is not ready yet.');
          result = await share.shareImage({base64: image, filename: `${name}.png`, title, message: model.title});
        } else {
          if (!model.files[kind]) return rejectWithValue(`This model has no ${kind.toUpperCase()} file.`);
          const {uri, headers} = extra.gateway.fileSource(target, id, kind);
          result = await share.shareFile({
            url: uri,
            headers,
            filename: `${name}.${kind}`,
            mimeType: kind === 'glb' ? 'model/gltf-binary' : 'model/vnd.usdz+zip',
            title,
            message: kind === 'usdz' ? `${model.title} — open on iPhone or iPad to see it in AR` : `${model.title} — 3D model (GLB)`,
          });
        }
      }
      extra.analytics.track('model_shared', {kind, result});
      return {id, kind, result};
    } catch (e) {
      return rejectWithValue(e instanceof Error ? e.message : String(e));
    }
  },
);

/** Stops every link to this model (the Mac forgets them). */
export const revokeShareLinks = createAppAsyncThunk('gallery/revokeShareLinks', async (id: string, {getState, extra, rejectWithValue}) => {
  const target = selectGatewayTarget(getState());
  if (!target?.token || !extra.gateway.revokeShareLinks) return rejectWithValue('Not available');
  try {
    await extra.gateway.revokeShareLinks(target, id);
    return id;
  } catch (e) {
    return rejectWithValue(e instanceof Error ? e.message : String(e));
  }
});

const SHARED_TEXT: Record<ShareKind, string> = {
  glb: '3D file shared',
  usdz: 'AR file shared',
  image: 'Picture shared',
  link: 'Link shared — it works for 24 hours on your Wi-Fi',
};

const gallerySlice = createSlice({
  name: 'gallery',
  initialState,
  reducers: {
    galleryCleared(state) {
      Object.assign(state, initialState);
    },
    modelUpserted(state, action: PayloadAction<ModelSummary>) {
      const i = state.models.findIndex(m => m.id === action.payload.id);
      if (i >= 0) state.models[i] = action.payload;
      else state.models.unshift(action.payload);
    },
  },
  extraReducers: builder => {
    builder
      .addCase(fetchModels.pending, state => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchModels.fulfilled, (state, action) => {
        state.status = 'loaded';
        state.models = [...action.payload].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        state.lastLoadedAt = new Date().toISOString();
      })
      .addCase(fetchModels.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? action.error.message ?? 'Failed to load models';
      })
      .addCase(deleteModel.pending, (state, action) => {
        state.deleting = action.meta.arg;
      })
      .addCase(deleteModel.fulfilled, (state, action) => {
        state.deleting = null;
        state.models = state.models.filter(m => m.id !== action.payload);
      })
      .addCase(shareModel.pending, (state, action) => {
        state.sharing = {id: action.meta.arg.id, kind: action.meta.arg.kind};
        state.shareNotice = null;
      })
      .addCase(shareModel.fulfilled, (state, action) => {
        state.sharing = null;
        const {id, kind, result} = action.payload;
        state.shareNotice = result === 'shared' ? {id, tone: 'success', text: SHARED_TEXT[kind]} : null;
      })
      .addCase(shareModel.rejected, (state, action) => {
        state.sharing = null;
        state.shareNotice = {id: action.meta.arg.id, tone: 'danger', text: action.payload ?? action.error.message ?? 'Sharing failed'};
      })
      .addCase(revokeShareLinks.fulfilled, (state, action) => {
        state.shareNotice = {id: action.payload, tone: 'success', text: 'Links stopped — they no longer open'};
      })
      .addCase(revokeShareLinks.rejected, (state, action) => {
        state.shareNotice = {id: action.meta.arg, tone: 'danger', text: action.payload ?? 'Could not stop the links'};
      })
      .addCase(deleteModel.rejected, (state, action) => {
        state.deleting = null;
        state.error = action.payload ?? 'Delete failed';
      });
  },
  selectors: {
    selectModels: state => state.models,
    selectGalleryStatus: state => state.status,
    selectGalleryError: state => state.error,
    selectDeleting: state => state.deleting,
    selectModelById: (state, id: string) => state.models.find(m => m.id === id),
    selectSharing: state => state.sharing,
    selectShareNotice: state => state.shareNotice,
  },
});

/**
 * Runtime state code-splitting: the gallery reducer is only added to the
 * shell's store when this mini app's bundle is downloaded and executed.
 */
export const injectedGallerySlice = gallerySlice.injectInto(rootReducer);
export const {galleryCleared, modelUpserted} = gallerySlice.actions;
export const {selectModels, selectGalleryStatus, selectGalleryError, selectDeleting, selectModelById, selectSharing, selectShareNotice} =
  injectedGallerySlice.selectors;
export const galleryReducer = gallerySlice.reducer;
