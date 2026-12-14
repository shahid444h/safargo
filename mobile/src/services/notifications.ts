import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function initPushNotifications(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await Notifications.requestPermissionsAsync();
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('safargo-alerts', {
        name: 'SafarGo Trip Alerts',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
  } catch {
    // Gracefully ignore in environments without notification permissions
  }
}

export interface SafarGoNotificationPayload {
  type?: string;
  notificationId?: string;
  bookingId?: string;
  scheduleId?: string;
  origin?: string;
  destination?: string;
  date?: string;
}

export async function triggerLocalPush(
  title: string,
  body: string,
  delaySeconds = 1,
  data?: SafarGoNotificationPayload
): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: true,
        data: (data ?? {}) as Record<string, unknown>,
      },
      trigger:
        delaySeconds <= 1
          ? null
          : {
              type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
              seconds: delaySeconds,
            },
    });
  } catch {
    // Ignore if unavailable in simulator/web
  }
}
