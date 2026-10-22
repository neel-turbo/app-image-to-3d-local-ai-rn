import {useCallback, useState} from 'react';
import {useAppDispatch} from '@threed/store';
import {importPhotos} from './thunks';

/** "Choose from gallery": runs the picker and explains anything it skipped or failed. */
export function useGalleryImport() {
  const dispatch = useAppDispatch();
  const [importing, setImporting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const choose = useCallback(async () => {
    setImporting(true);
    setNote(null);
    const res = await dispatch(importPhotos());
    setImporting(false);
    if (importPhotos.rejected.match(res)) setNote((res.payload as string | undefined) ?? "Couldn't open your photos.");
    else if (res.payload.skipped) setNote(`${res.payload.skipped} photo${res.payload.skipped === 1 ? '' : 's'} skipped: only JPEG, PNG and HEIC photos can be used.`);
  }, [dispatch]);
  return {importing, note, choose, clearNote: () => setNote(null)};
}
