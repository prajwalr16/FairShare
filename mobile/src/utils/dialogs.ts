import { Alert, Platform } from 'react-native';

export function showAlert(
  title: string,
  message?: string,
  onOk?: () => void | Promise<void>,
): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const full = message ? `${title}\n\n${message}` : title;
    window.alert(full);
    if (onOk) {
      void onOk();
    }
    return;
  }

  Alert.alert(
    title,
    message,
    onOk
      ? [{ text: 'Done', onPress: () => void onOk() }]
      : [{ text: 'OK' }],
  );
}

export function showConfirm(options: {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}): void {
  const {
    title,
    message,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    destructive = false,
    onConfirm,
  } = options;

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const confirmed = window.confirm(`${title}\n\n${message}`);
    if (confirmed) {
      void onConfirm();
    }
    return;
  }

  Alert.alert(title, message, [
    { text: cancelText, style: 'cancel' },
    {
      text: confirmText,
      style: destructive ? 'destructive' : 'default',
      onPress: () => void onConfirm(),
    },
  ]);
}
