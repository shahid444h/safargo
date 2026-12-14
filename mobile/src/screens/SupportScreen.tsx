import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { LanguageModal } from '../components/LanguageModal';
import { useApp } from '../context/AppContext';
import { LANGUAGES } from '../i18n/translations';
import { safargoApi } from '../services/api';
import { COLORS, SHADOW } from '../theme';
import { Review, SupportTicket } from '../types';
import { formatShortDate } from '../utils/format';

export const SupportScreen: React.FC = () => {
  const { operators, loyalty, language, t, apiBaseUrl, backendConnected, logout } = useApp();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<SupportTicket['category']>('booking');
  const [langModal, setLangModal] = useState(false);

  const loadData = async () => {
    try {
      const [revRes, tktRes] = await Promise.all([
        safargoApi.getReviews(),
        safargoApi.getTickets(),
      ]);
      setReviews(revRes.reviews);
      setTickets(tktRes.tickets);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSubmitTicket = async () => {
    if (!subject.trim() || !message.trim()) {
      Alert.alert('Missing Details', 'Please enter both a subject and a message.');
      return;
    }
    try {
      await safargoApi.createTicket({
        subject: subject.trim(),
        category,
        message: message.trim(),
      });
      setSubject('');
      setMessage('');
      await loadData();
      Alert.alert('Ticket Submitted', 'Our 24/7 support team received your ticket.');
    } catch (err) {
      Alert.alert('Error', (err as Error).message);
    }
  };

  const currentLang = LANGUAGES.find((l) => l.code === language);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.body}>
      <View style={styles.headerBanner}>
        <Text style={styles.title}>{t.supportTitle}</Text>
        <Text style={styles.headerSub}>24/7 Passenger Care, Help Desk &amp; Verified Operator Ratings</Text>
      </View>

      {/* Language & Profile Card */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.cardTitle}>{loyalty?.name || 'Passenger'}</Text>
            <Text style={styles.subText}>
              {loyalty?.email} • {backendConnected ? 'Verified Member' : 'Offline Mode'}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TouchableOpacity
              style={styles.langBtn}
              onPress={() => setLangModal(true)}
            >
              <Ionicons name="globe-outline" size={16} color={COLORS.primary} />
              <Text style={styles.langBtnText}>{currentLang?.nativeLabel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.langBtn, { backgroundColor: COLORS.dangerLight }]}
              onPress={logout}
            >
              <Ionicons name="log-out-outline" size={16} color={COLORS.danger} />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Create Support Ticket */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t.submitTicket}</Text>
        <View style={styles.catRow}>
          {(['booking', 'refund', 'boarding', 'app'] as const).map((c) => (
            <TouchableOpacity
              key={c}
              style={[styles.catChip, category === c && styles.catChipActive]}
              onPress={() => setCategory(c)}
            >
              <Text
                style={[styles.catText, category === c && { color: '#FFFFFF' }]}
              >
                {c}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <TextInput
          style={styles.input}
          value={subject}
          onChangeText={setSubject}
          placeholder="Subject (e.g. Refund status, Seat change)"
          placeholderTextColor="#64748B"
        />
        <TextInput
          style={[styles.input, { height: 80, textAlignVertical: 'top' }]}
          value={message}
          onChangeText={setMessage}
          placeholder="Describe how we can help..."
          placeholderTextColor="#64748B"
          multiline
        />
        <TouchableOpacity style={styles.submitBtn} onPress={handleSubmitTicket}>
          <Text style={styles.submitText}>{t.submitTicket}</Text>
        </TouchableOpacity>
      </View>

      {/* Support Tickets */}
      <Text style={styles.sectionHeader}>Your Support Tickets</Text>
      {tickets.map((tk) => (
        <View key={tk.id} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>{tk.subject}</Text>
            <View style={styles.statusPill}>
              <Text style={styles.statusText}>{tk.status}</Text>
            </View>
          </View>
          <Text style={styles.subText}>
            {tk.category.toUpperCase()} • {formatShortDate(tk.createdAt)}
          </Text>
          {tk.replies.map((r, idx) => (
            <View
              key={idx}
              style={[
                styles.replyBox,
                r.sender === 'support' && styles.replySupport,
              ]}
            >
              <Text style={styles.replySender}>
                {r.sender === 'support' ? 'SafarGo Support' : 'You'}
              </Text>
              <Text style={styles.replyText}>{r.text}</Text>
            </View>
          ))}
        </View>
      ))}

      {/* Operator Ratings & Reviews */}
      <Text style={styles.sectionHeader}>{t.reviewsTitle}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }} style={{ marginBottom: 12 }}>
        {operators.map((op) => (
          <View key={op.id} style={styles.opRatingCard}>
            <Text style={styles.opName}>{op.name}</Text>
            <View style={styles.starRow}>
              <Ionicons name="star" size={14} color={COLORS.amber} />
              <Text style={styles.opScore}>
                {op.rating} ({op.reviewCount})
              </Text>
            </View>
          </View>
        ))}
      </ScrollView>

      {reviews.map((rev) => {
        const op = operators.find((o) => o.id === rev.operatorId);
        return (
          <View key={rev.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{rev.passengerName}</Text>
              <View style={styles.starRow}>
                <Ionicons name="star" size={14} color={COLORS.amber} />
                <Text style={styles.opScore}>{rev.rating}/5</Text>
              </View>
            </View>
            <Text style={styles.opLabel}>{op?.name || rev.operatorId}</Text>
            <Text style={styles.reviewText}>{rev.comment}</Text>
          </View>
        );
      })}

      <LanguageModal visible={langModal} onClose={() => setLangModal(false)} />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  body: { paddingBottom: 34, gap: 12 },
  headerBanner: {
    backgroundColor: '#06101E',
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 22,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  title: { fontSize: 23, fontWeight: '900', color: '#FFFFFF' },
  headerSub: { fontSize: 12, color: '#5EEAD4', fontWeight: '600', marginTop: 3 },
  card: {
    backgroundColor: COLORS.card,
    marginHorizontal: 16,
    borderRadius: 16,
    padding: 14,
    ...SHADOW,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  subText: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  langBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  langBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.primaryDark },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text, marginBottom: 10 },
  sectionHeader: { fontSize: 16, fontWeight: '800', color: COLORS.text, marginTop: 8, marginHorizontal: 16 },
  catRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  catChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  catText: { fontSize: 12, fontWeight: '600', color: COLORS.text, textTransform: 'capitalize' },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 10,
  },
  submitBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  submitText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  statusPill: {
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  statusText: { fontSize: 11, fontWeight: '700', color: COLORS.primaryDark, textTransform: 'uppercase' },
  replyBox: {
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
  },
  replySupport: { backgroundColor: '#F0FDFA', borderLeftWidth: 3, borderLeftColor: COLORS.primary },
  replySender: { fontSize: 11, fontWeight: '700', color: COLORS.textMuted },
  replyText: { fontSize: 13, color: COLORS.text, marginTop: 2 },
  opRatingCard: {
    backgroundColor: COLORS.card,
    borderRadius: 14,
    padding: 12,
    marginRight: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    minWidth: 145,
  },
  opName: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  starRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  opScore: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  opLabel: { fontSize: 12, fontWeight: '600', color: COLORS.primary, marginTop: 2 },
  reviewText: { fontSize: 13, color: COLORS.text, marginTop: 6, lineHeight: 18 },
});
