import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { observer } from 'mobx-react-lite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createJsonStorage } from 'mst-persistent-store';
import { createExpoPersistentStore } from './src/store';

const universalStorage = createJsonStorage(() => AsyncStorage);

const [ExpoStoreProvider, useExpoStore, expoStoreControl] =
  createExpoPersistentStore(universalStorage);

const StoreView = observer(() => {
  const store = useExpoStore();
  const hydration = expoStoreControl.useHydrationStatus();

  return (
    <View style={styles.container}>
      <Text testID="mode">Mode: {store.mode}</Text>
      <Text testID="label">Label: {store.label}</Text>
      <Text testID="status">Hydration: {hydration.status}</Text>
      <StatusBar style="auto" />
    </View>
  );
});

export default function App() {
  return (
    <ExpoStoreProvider fallback={<Text>Hydrating Expo Store...</Text>}>
      <StoreView />
    </ExpoStoreProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
