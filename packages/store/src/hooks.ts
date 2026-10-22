import {createAsyncThunk} from '@reduxjs/toolkit';
import {useDispatch, useSelector, useStore} from 'react-redux';
import type {AppServices} from './ports';
import type {RootState} from './rootReducer';
import type {AppDispatch, AppStore} from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
export const useAppStore = useStore.withTypes<AppStore>();

export const createAppAsyncThunk = createAsyncThunk.withTypes<{
  state: RootState;
  dispatch: AppDispatch;
  extra: AppServices;
  rejectValue: string;
}>();
