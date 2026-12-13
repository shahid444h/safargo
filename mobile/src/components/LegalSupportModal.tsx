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
import { SafeAreaView } from 'react-native-safe-area-context';
import { COLORS } from '../theme';

export type LegalTopic = 'terms' | 'privacy' | 'support' | null;

interface LegalSupportModalProps {
  topic: LegalTopic;
  onClose: () => void;
  onOpenGuestSupport?: () => void;
}

export const LegalSupportModal: React.FC<LegalSupportModalProps> = ({
  topic,
  onClose,
}) => {
  if (!topic) return null;

  const title =
    topic === 'terms'
      ? 'SafarGo Terms & Conditions'
      : topic === 'privacy'
      ? 'SafarGo Privacy Policy'
      : 'Customer Support & Help Center';

  return (
    <Modal visible={Boolean(topic)} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>{title}</Text>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={22} color={COLORS.navy} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {topic === 'terms' && (
            <>
              <Text style={styles.lead}>Effective for SafarGo India &amp; Regional Intercity Travel</Text>
              <Text style={styles.sectionTitle}>1. Account Registration &amp; Verification</Text>
              <Text style={styles.copy}>
                Passengers must provide accurate full name, valid mobile number (+91 or international), and email address. Account activation requires SMS OTP verification.
              </Text>
              <Text style={styles.sectionTitle}>2. Seat Holds, Booking &amp; QR Boarding</Text>
              <Text style={styles.copy}>
                Selected seats are temporarily reserved for 5 minutes during checkout. Confirmed tickets generate a verifiable QR code scanned by the bus captain prior to departure.
              </Text>
              <Text style={styles.sectionTitle}>3. Cancellations &amp; Refunds</Text>
              <Text style={styles.copy}>
                Cancellation policies and refund eligibility follow the selected bus operator&apos;s published fare rules displayed before payment confirmation.
              </Text>
            </>
          )}

          {topic === 'privacy' && (
            <>
              <Text style={styles.lead}>Your travel data protection commitment</Text>
              <Text style={styles.sectionTitle}>1. Information We Collect</Text>
              <Text style={styles.copy}>
                SafarGo stores your name, verified E.164 phone number, email address, passenger manifests for booked trips, and encrypted password hashes. Passwords and verification codes are hashed and never stored in plaintext.
              </Text>
              <Text style={styles.sectionTitle}>2. Trip Safety &amp; Notifications</Text>
              <Text style={styles.copy}>
                Your contact information is shared strictly with your selected licensed bus operator for passenger manifest, QR check-in, and real-time departure updates.
              </Text>
            </>
          )}

          {topic === 'support' && (
            <>
              <View style={styles.supportCard}>
                <Ionicons name="headset" size={26} color={COLORS.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.supportHeading}>24/7 India Passenger Care</Text>
                  <Text style={styles.copy}>
                    Hyderabad · Bengaluru · Mumbai · Delhi · Chennai &amp; Intercity Corridors
                  </Text>
                </View>
              </View>
              <View style={styles.infoRow}>
                <Ionicons name="call-outline" size={18} color={COLORS.primaryDark} />
                <Text style={styles.infoText}>Hotline: +91 40 4800 9000</Text>
              </View>
              <View style={styles.infoRow}>
                <Ionicons name="mail-outline" size={18} color={COLORS.primaryDark} />
                <Text style={styles.infoText}>Email: care@safargo.in</Text>
              </View>
              <View style={styles.infoRow}>
                <Ionicons name="time-outline" size={18} color={COLORS.primaryDark} />
                <Text style={styles.infoText}>Response Time: Under 10 minutes for active bookings</Text>
              </View>
            </>
          )}
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={styles.doneBtn} onPress={onClose}>
            <Text style={styles.doneText}>Close</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: 17, fontWeight: '800', color: COLORS.navy },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { padding: 20, gap: 12 },
  lead: { fontSize: 13, fontWeight: '700', color: COLORS.primaryDark, marginBottom: 4 },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: COLORS.navy, marginTop: 6 },
  copy: { fontSize: 13.5, color: COLORS.textMuted, lineHeight: 20 },
  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 14,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#CCFBF1',
    marginBottom: 8,
  },
  supportHeading: { fontSize: 15, fontWeight: '800', color: COLORS.navy, marginBottom: 2 },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
  },
  infoText: { fontSize: 14, fontWeight: '700', color: COLORS.navy },
  footer: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  doneBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  doneText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
