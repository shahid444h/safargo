import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { COLORS, SHADOW } from '../theme';
import { formatShortDate } from '../utils/format';

export const RewardsScreen: React.FC = () => {
  const { authRole, openAuthPrompt, loyalty, rewards, promos, t, refreshSync } = useApp();
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const handleClaim = async (rewardId: string) => {
    setClaimingId(rewardId);
    try {
      const res = await safargoApi.claimReward(rewardId);
      await refreshSync();
      Alert.alert(
        'Reward Claimed!',
        `Promo code ${res.reward.promoCode} unlocked! Apply it during checkout for INR ${res.reward.discountValue} off.`
      );
    } catch (err) {
      Alert.alert('Cannot Claim', (err as Error).message);
    } finally {
      setClaimingId(null);
    }
  };

  const points = loyalty?.points ?? 0;
  const lifetime = loyalty?.lifetimePoints ?? 0;
  const nextGoal = lifetime >= 2500 ? 2500 : lifetime >= 1000 ? 2500 : 1000;
  const progress = Math.min(100, Math.round((lifetime / nextGoal) * 100));

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.body}>
      <View style={styles.headerBanner}>
        <Text style={styles.title}>{t.loyaltyTitle}</Text>
        <Text style={styles.headerSub}>Earn points on every journey &amp; unlock instant vouchers</Text>
      </View>

      {!authRole && (
        <View
          style={{
            marginHorizontal: 16,
            backgroundColor: '#F0FDFA',
            borderWidth: 1,
            borderColor: '#CCFBF1',
            borderRadius: 14,
            padding: 14,
            marginBottom: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: COLORS.navy }}>
              Earn SafarGo Loyalty Points
            </Text>
            <Text style={{ fontSize: 12, color: COLORS.textMuted, marginTop: 2 }}>
              Sign in or verify your +91 account to claim vouchers.
            </Text>
          </View>
          <TouchableOpacity
            style={{
              backgroundColor: COLORS.primary,
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderRadius: 10,
            }}
            onPress={() => openAuthPrompt('login')}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
              Sign In
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.tierCard}>
        <View style={styles.tierTop}>
          <View>
            <Text style={styles.tierLabel}>{loyalty?.tier || 'Gold'} Member</Text>
            <Text style={styles.pointsBig}>{points} pts</Text>
            <Text style={styles.pointsSub}>{t.availablePoints}</Text>
          </View>
          <Ionicons name="trophy" size={44} color="#FDE68A" />
        </View>
        <View style={styles.progressBg}>
          <View style={[styles.progressFill, { width: `${progress}%` }]} />
        </View>
        <Text style={styles.progressText}>
          {lifetime} / {nextGoal} lifetime pts • 50 pts = INR 1 instant discount
        </Text>
      </View>

      <Text style={styles.section}>Active Promo Campaigns</Text>
      {promos.map((p) => (
        <View key={p.code} style={styles.promoCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.promoTitle}>{p.title}</Text>
            <Text style={styles.promoDesc}>{p.description}</Text>
          </View>
          <View style={styles.codePill}>
            <Text style={styles.codeText}>{p.code}</Text>
          </View>
        </View>
      ))}

      <Text style={styles.section}>Redeem Loyalty Vouchers</Text>
      {rewards.map((r) => {
        const claimed = loyalty?.claimedRewards.includes(r.id);
        const canAfford = points >= r.pointsCost;
        return (
          <View key={r.id} style={styles.rewardCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rewardTitle}>{r.title}</Text>
              <Text style={styles.rewardDesc}>{r.description}</Text>
              <Text style={styles.rewardCost}>
                {r.pointsCost} pts • Code: {r.promoCode}
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.claimBtn,
                (!canAfford || claimed) && styles.claimBtnDisabled,
              ]}
              disabled={!canAfford || claimed || claimingId === r.id}
              onPress={() => handleClaim(r.id)}
            >
              {claimingId === r.id ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.claimText}>
                  {claimed ? 'Claimed' : t.claimReward}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        );
      })}

      <Text style={styles.section}>Points Activity</Text>
      {(loyalty?.history ?? []).map((h) => (
        <View key={h.id} style={styles.historyRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.histDesc}>{h.description}</Text>
            <Text style={styles.histDate}>{formatShortDate(h.createdAt)}</Text>
          </View>
          <Text
            style={[
              styles.histDelta,
              { color: h.pointsDelta >= 0 ? COLORS.accent : COLORS.danger },
            ]}
          >
            {h.pointsDelta >= 0 ? `+${h.pointsDelta}` : h.pointsDelta} pts
          </Text>
        </View>
      ))}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  body: { paddingBottom: 32, gap: 0 },
  headerBanner: {
    backgroundColor: '#06101E',
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 24,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    marginBottom: 14,
  },
  title: { fontSize: 23, fontWeight: '900', color: '#FFFFFF' },
  headerSub: { fontSize: 12, color: '#5EEAD4', fontWeight: '600', marginTop: 3 },
  tierCard: {
    backgroundColor: '#0F172A',
    marginHorizontal: 16,
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(94,234,212,0.28)',
    ...SHADOW,
  },
  tierTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tierLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#99F6E4',
    textTransform: 'uppercase',
  },
  pointsBig: { fontSize: 34, fontWeight: '800', color: '#FFFFFF', marginTop: 4 },
  pointsSub: { fontSize: 12, color: '#CCFBF1' },
  progressBg: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.2)',
    marginTop: 16,
    overflow: 'hidden',
  },
  progressFill: { height: 8, backgroundColor: '#FDE68A' },
  progressText: { fontSize: 11, color: '#CCFBF1', marginTop: 8 },
  section: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    marginTop: 20,
    marginBottom: 10,
    marginHorizontal: 16,
  },
  promoCard: {
    backgroundColor: COLORS.card,
    marginHorizontal: 16,
    borderRadius: 16,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderLeftWidth: 4,
    borderLeftColor: '#0D9488',
  },
  promoTitle: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  promoDesc: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  codePill: {
    backgroundColor: COLORS.amberLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  codeText: { fontSize: 12, fontWeight: '800', color: '#92400E' },
  rewardCard: {
    backgroundColor: COLORS.card,
    marginHorizontal: 16,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 10,
    ...SHADOW,
  },
  rewardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  rewardDesc: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  rewardCost: { fontSize: 12, fontWeight: '700', color: COLORS.primary, marginTop: 4 },
  claimBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  claimBtnDisabled: { backgroundColor: '#94A3B8' },
  claimText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  historyRow: {
    backgroundColor: COLORS.card,
    marginHorizontal: 16,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  histDesc: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  histDate: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  histDelta: { fontSize: 14, fontWeight: '800' },
});
