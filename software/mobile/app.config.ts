/// <reference types="node" />
import { existsSync } from 'node:fs';

import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Push (FCM) só entra no build quando os arquivos do Firebase existem:
 *   GOOGLE_SERVICES_JSON=./google-services.json
 *   GOOGLE_SERVICE_INFO_PLIST=./GoogleService-Info.plist
 * Sem eles o app funciona normalmente, apenas sem notificações.
 */
const androidFirebase = process.env.GOOGLE_SERVICES_JSON ?? './google-services.json';
const iosFirebase = process.env.GOOGLE_SERVICE_INFO_PLIST ?? './GoogleService-Info.plist';
const hasAndroidFirebase = existsSync(androidFirebase);
const hasIosFirebase = existsSync(iosFirebase);
const withFirebase = hasAndroidFirebase || hasIosFirebase;

const BLUETOOTH_USAGE = 'O Bluetooth é usado para configurar o monitor de nível.';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Nível',
  slug: 'monitor-nivel',
  scheme: 'nivel',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: process.env.IOS_BUNDLE_ID ?? 'com.example.nivel',
    supportsTablet: false,
    // Sem a permissão de push (aps-environment) o iOS não entrega token do APNs.
    // O Xcode troca para "production" ao assinar para a loja.
    ...(hasIosFirebase
      ? { googleServicesFile: iosFirebase, entitlements: { 'aps-environment': 'development' } }
      : {}),
    infoPlist: {
      NSBluetoothAlwaysUsageDescription: BLUETOOTH_USAGE,
      NSCameraUsageDescription: 'A câmera lê o QR code da etiqueta do monitor.',
    },
  },
  android: {
    package: process.env.ANDROID_PACKAGE ?? 'com.example.nivel',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    ...(hasAndroidFirebase ? { googleServicesFile: androidFirebase } : {}),
    permissions: [
      // As do Bluetooth (e a localização, só até o Android 11) vêm do plugin de BLE.
      'android.permission.CAMERA',
      'android.permission.POST_NOTIFICATIONS',
    ],
    // Declarada pela biblioteca de BLE; o app nunca usa localização.
    blockedPermissions: ['android.permission.ACCESS_COARSE_LOCATION'],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    ['expo-camera', { cameraPermission: 'A câmera lê o QR code da etiqueta do monitor.' }],
    [
      '@orbital-systems/react-native-esp-idf-provisioning',
      {
        transport: 'ble',
        // Android 12+: sem isto a biblioteca exige localização e a busca nunca acha o monitor.
        neverForLocation: true,
        bluetoothAlwaysPermission: BLUETOOTH_USAGE,
      },
    ],
    // Firebase Apple SDK 13+ só via SPM: exige frameworks dinâmicos no iOS.
    ['expo-build-properties', { ios: withFirebase ? { useFrameworks: 'dynamic' } : {} }],
    ...(withFirebase ? ['@react-native-firebase/app', '@react-native-firebase/messaging'] : []),
  ],
  experiments: { typedRoutes: true },
  extra: { firebase: withFirebase },
});
