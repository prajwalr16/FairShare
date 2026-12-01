import { Platform } from 'react-native';
import { apiRequest } from './apiClient';

/**
 * Register push token with the FairShare API backend.
 * Zero-cost service using Expo's free push notification infrastructure and Web Notification API.
 */
export async function registerPushNotificationToken(): Promise<boolean> {
  try {
      if (Platform.OS === 'web') {
        if (typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'default') {
            const permission = await Notification.requestPermission();
            return permission === 'granted';
          }
          return Notification.permission === 'granted';
        }
        return false;
      }

      let Notifications: any;
      let Device: any;
      try {
        Notifications = require('expo-notifications');
        Device = require('expo-device');
      } catch {
        // Optional native notification modules are not bundled in this build.
        return false;
      }

      if (!Device?.isDevice || typeof Notifications?.getPermissionsAsync !== 'function') {
        return false;
      }

      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') {
        return false;
      }

      const tokenData = await Notifications.getExpoPushTokenAsync();
      const token = tokenData?.data;
      if (token) {
        await apiRequest('/notifications/register-token', {
          method: 'POST',
          body: {
            token,
            platform: Platform.OS,
          },
        });
        return true;
      }

      return false;
  } catch {
    return false;
  }
}

