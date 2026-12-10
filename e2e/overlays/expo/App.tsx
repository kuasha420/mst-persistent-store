import React from 'react';
import { Text, View } from 'react-native';
import { observer } from 'mobx-react-lite';
import { createExpoTestStore } from './src/store';

const [ExpoProvider, useExpoStore] = createExpoTestStore('e2e-expo-app');

const Home = observer(() => {
  const store = useExpoStore();
  return (
    <View>
      <Text>{store.note}</Text>
    </View>
  );
});

export default function App() {
  return (
    <ExpoProvider>
      <Home />
    </ExpoProvider>
  );
}
