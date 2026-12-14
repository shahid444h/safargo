import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View, type ViewStyle } from 'react-native';

interface SkeletonCardProps {
  count?: number;
  style?: ViewStyle;
}

export const SkeletonLoader: React.FC<SkeletonCardProps> = ({ count = 3, style }) => {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.9,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 750,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={[styles.stack, style]}>
      {Array.from({ length: count }).map((_, idx) => (
        <Animated.View key={idx} style={[styles.card, { opacity: pulse }]}>
          <View style={styles.rowBetween}>
            <View style={[styles.bar, { width: '54%', height: 16 }]} />
            <View style={[styles.bar, { width: 72, height: 20, borderRadius: 10 }]} />
          </View>
          <View style={[styles.bar, { width: '78%', height: 12, marginTop: 10 }]} />
          <View style={[styles.rowBetween, { marginTop: 14 }]}>
            <View style={[styles.bar, { width: '40%', height: 11 }]} />
            <View style={[styles.bar, { width: 98, height: 30, borderRadius: 8 }]} />
          </View>
        </Animated.View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  stack: {
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  bar: {
    backgroundColor: '#E2E8F0',
    borderRadius: 6,
  },
});
