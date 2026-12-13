import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { COLORS } from '../theme';
import { formatTime } from '../utils/format';

interface Props {
  visible: boolean;
  onClose: () => void;
}

export const NotificationsModal: React.FC<Props> = ({ visible, onClose }) => {
  const { notifications, markAllNotificationsRead, openExploreWithRoute, t } = useApp();

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>{t.notifications}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <TouchableOpacity onPress={markAllNotificationsRead}>
                <Text style={styles.markRead}>{t.markAllRead}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onClose}>
                <Ionicons name="close" size={22} color={COLORS.text} />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {notifications.length === 0 ? (
              <Text style={styles.empty}>No notifications yet.</Text>
            ) : (
              notifications.map((n) => (
                <TouchableOpacity
                  key={n.id}
                  activeOpacity={n.metadata?.destination ? 0.7 : 1}
                  onPress={() => {
                    if (n.metadata?.destination) {
                      onClose();
                      openExploreWithRoute(
                        n.metadata.origin,
                        n.metadata.destination,
                        n.metadata.date
                      );
                    }
                  }}
                  style={[styles.card, !n.read && styles.cardUnread]}
                >
                  <View style={styles.rowTop}>
                    <Text style={styles.itemTitle}>{n.title}</Text>
                    <Text style={styles.itemTime}>{formatTime(n.createdAt)}</Text>
                  </View>
                  <Text style={styles.itemBody}>{n.body}</Text>
                  {n.metadata?.destination && (
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: COLORS.primary, marginTop: 6 }}>
                      View Matching Buses →
                    </Text>
                  )}
                </TouchableOpacity>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '80%',
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 18,
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: 17, fontWeight: '700', color: COLORS.text },
  markRead: { fontSize: 13, fontWeight: '600', color: COLORS.primary },
  body: { padding: 16, gap: 10 },
  empty: { textAlign: 'center', color: COLORS.textMuted, marginTop: 24 },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardUnread: {
    borderColor: COLORS.primary,
    backgroundColor: '#F0FDFA',
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  itemTitle: { fontSize: 14, fontWeight: '700', color: COLORS.text, flex: 1 },
  itemTime: { fontSize: 11, color: COLORS.textMuted },
  itemBody: { fontSize: 13, color: COLORS.textMuted, lineHeight: 18 },
});
