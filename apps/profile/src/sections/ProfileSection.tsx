import React, {useEffect, useState} from 'react';
import {View} from 'react-native';
import {nameChanged, selectUserName, useAppDispatch, useAppSelector, validateName} from '@threed/store';
import {AppText, Avatar, Button, Card, TextField} from '@threed/ui';
import {useTheme} from '@threed/theme';

export function ProfileSection() {
  const dispatch = useAppDispatch();
  const savedName = useAppSelector(selectUserName);
  const {spacing} = useTheme();
  const [draft, setDraft] = useState(savedName);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => setDraft(savedName), [savedName]);

  const dirty = draft.trim() !== savedName;
  const save = () => {
    const problem = validateName(draft);
    setError(problem);
    if (problem) return;
    dispatch(nameChanged(draft));
    setSaved(true);
  };

  return (
    <Card style={{gap: spacing.lg}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: spacing.lg}}>
        <Avatar testID="profile-avatar" name={savedName} />
        <View style={{flex: 1}}>
          <AppText testID="profile-display-name" variant="title">
            {savedName || 'Your name'}
          </AppText>
          <AppText tone="muted">Shown on models you build</AppText>
        </View>
      </View>
      <TextField
        testID="profile-name-input"
        label="Name"
        value={draft}
        onChangeText={text => {
          setDraft(text);
          setSaved(false);
          if (error) setError(null);
        }}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={save}
        maxLength={60}
        error={error}
        hint={saved ? 'Saved ✓' : undefined}
      />
      <Button testID="profile-save" title="Save name" disabled={!dirty} onPress={save} />
    </Card>
  );
}
