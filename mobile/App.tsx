import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View, Modal } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppErrorBoundary } from './src/components/AppErrorBoundary';
import { AppProvider, useApp } from './src/context/AppContext';
import { AuthScreen } from './src/screens/AuthScreen';
import { BookingsScreen } from './src/screens/BookingsScreen';
import { LiveTrackScreen } from './src/screens/LiveTrackScreen';
import { RewardsScreen } from './src/screens/RewardsScreen';
import { SearchScreen } from './src/screens/SearchScreen';
import { SupportScreen } from './src/screens/SupportScreen';
import { COLORS } from './src/theme';

type TabKey = 'explore' | 'track' | 'trips' | 'rewards' | 'support';

const MainShell: React.FC = () => {
  const {
    authRole,
    guestBrowsing,
    authPromptVisible,
    authStartMode,
    closeAuthPrompt,
    t,
    isRtl,
    activeTab,
    setActiveTab,
    trackedScheduleId,
    loggedInOperator,
    logout,
    accountSuspendedMessage,
    clearSuspendedMessage,
  } = useApp();

  if (accountSuspendedMessage) {
    return (
      <SafeAreaView style={[styles.safe, { justifyContent: 'center', padding: 24 }]}>
        <StatusBar style="light" />
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 20, padding: 22, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="ban" size={26} color="#DC2626" />
            <Text style={{ fontSize: 18, fontWeight: '800', color: '#991B1B', flex: 1 }}>
              Account Suspended
            </Text>
          </View>
          <Text style={{ fontSize: 14, color: '#334155', lineHeight: 20 }}>
            {accountSuspendedMessage}
          </Text>
          <TouchableOpacity
            style={{
              backgroundColor: '#0F172A',
              paddingVertical: 12,
              borderRadius: 12,
              alignItems: 'center',
              marginTop: 4,
            }}
            onPress={clearSuspendedMessage}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>
              Back to Sign In
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!authRole && !guestBrowsing) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="light" />
        <AuthScreen />
      </SafeAreaView>
    );
  }

  // Dedicated Operator / Bus Captain GPS Mode (isolated to logged-in operator)
  if (authRole === 'operator') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="light" />
        <View style={styles.opTopBar}>
          <View>
            <Text style={styles.opTopTitle}>
              {loggedInOperator?.name} ({loggedInOperator?.code})
            </Text>
            <Text style={styles.opTopSub}>Operator Live GPS Console</Text>
          </View>
          <TouchableOpacity style={styles.signOutPill} onPress={logout}>
            <Ionicons name="log-out-outline" size={16} color="#FFFFFF" />
            <Text style={styles.signOutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.content}>
          <LiveTrackScreen initialScheduleId={trackedScheduleId} operatorOnly />
        </View>
      </SafeAreaView>
    );
  }

  const tabs: { key: TabKey; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { key: 'explore', label: t.tabExplore, icon: 'search' },
    { key: 'track', label: 'Live Track', icon: 'navigate' },
    { key: 'trips', label: t.tabTrips, icon: 'ticket' },
    { key: 'rewards', label: t.tabRewards, icon: 'gift' },
    { key: 'support', label: t.tabSupport, icon: 'chatbubbles' },
  ];

  return (
    <SafeAreaView
      style={[styles.safe, { direction: isRtl ? 'rtl' : 'ltr' }]}
      edges={['top', 'bottom']}
    >
      <StatusBar style="light" />
      <View style={styles.content}>
        {activeTab === 'explore' && <SearchScreen />}
        {activeTab === 'track' && (
          <LiveTrackScreen initialScheduleId={trackedScheduleId} />
        )}
        {activeTab === 'trips' && <BookingsScreen />}
        {activeTab === 'rewards' && <RewardsScreen />}
        {activeTab === 'support' && <SupportScreen />}
      </View>

      <View style={styles.tabBar}>
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tabItem}
              onPress={() => setActiveTab(tab.key)}
            >
              <Ionicons
                name={
                  active
                    ? tab.icon
                    : (`${tab.icon}-outline` as keyof typeof Ionicons.glyphMap)
                }
                size={21}
                color={active ? COLORS.primary : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.tabLabel,
                  active && { color: COLORS.primary, fontWeight: '700' },
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Modal
        visible={authPromptVisible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={closeAuthPrompt}
      >
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <AuthScreen
            initialView={authStartMode}
            isModal
            onCloseModal={closeAuthPrompt}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
        <AppProvider>
          <MainShell />
        </AppProvider>
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.primary },
  content: { flex: 1, backgroundColor: COLORS.bg },
  opTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.primary,
  },
  opTopTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  opTopSub: { color: '#CCFBF1', fontSize: 11.5 },
  signOutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  signOutText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.card,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabLabel: { fontSize: 10.5, color: COLORS.textMuted, fontWeight: '600' },
});
