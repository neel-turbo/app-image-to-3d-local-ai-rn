import {createSlice, type PayloadAction} from '@reduxjs/toolkit';
import {stateHydrated} from '../hydration';

export interface UserState {
  name: string;
  deviceId: string;
  analyticsConsent: boolean;
  createdAt: string | null;
}

export const initialUserState: UserState = {name: '', deviceId: '', analyticsConsent: true, createdAt: null};

export const NAME_MAX_LENGTH = 40;
const NAME_PATTERN = /^[\p{L}\p{M}0-9 .'-]+$/u;

/** Returns a user-facing error, or null when the name is valid. */
export function validateName(raw: string): string | null {
  const name = raw.trim();
  if (!name) return 'Please enter your name.';
  if (name.length > NAME_MAX_LENGTH) return `Keep it under ${NAME_MAX_LENGTH} characters.`;
  if (!NAME_PATTERN.test(name)) return "Use letters, numbers, spaces, dots, hyphens or apostrophes.";
  return null;
}

export const userSlice = createSlice({
  name: 'user',
  initialState: initialUserState,
  reducers: {
    nameChanged: {
      reducer(state, action: PayloadAction<string>) {
        state.name = action.payload;
      },
      // Normalise in the action creator so every caller stores the same shape.
      prepare(name: string) {
        return {payload: name.trim().replace(/\s+/g, ' ')};
      },
    },
    consentChanged(state, action: PayloadAction<boolean>) {
      state.analyticsConsent = action.payload;
    },
    deviceIdAssigned(state, action: PayloadAction<{deviceId: string; createdAt: string}>) {
      if (!state.deviceId) {
        state.deviceId = action.payload.deviceId;
        state.createdAt = action.payload.createdAt;
      }
    },
  },
  extraReducers: builder => {
    builder.addCase(stateHydrated, (state, {payload}) => {
      if (payload.user) Object.assign(state, payload.user);
    });
  },
  selectors: {
    selectUserName: state => state.name,
    selectDeviceId: state => state.deviceId,
    selectAnalyticsConsent: state => state.analyticsConsent,
  },
});

export const {nameChanged, consentChanged, deviceIdAssigned} = userSlice.actions;
export const {selectUserName, selectDeviceId, selectAnalyticsConsent} = userSlice.selectors;
