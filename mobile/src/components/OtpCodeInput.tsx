import React, { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { COLORS } from '../theme';

interface OtpCodeInputProps {
  value: string;
  onChange: (nextCode: string) => void;
  hasError?: boolean;
  disabled?: boolean;
}

export const OtpCodeInput: React.FC<OtpCodeInputProps> = ({
  value,
  onChange,
  hasError,
  disabled,
}) => {
  const inputRefs = useRef<(React.ComponentRef<typeof TextInput> | null)[]>([]);
  const [focusedIdx, setFocusedIdx] = useState<number>(0);

  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  const handleDigitChange = (idx: number, rawText: string) => {
    const cleaned = rawText.replace(/\D/g, '');
    // Full-code paste or autofill support (SMS autofill pastes all 6 digits at once)
    if (cleaned.length > 1) {
      const sliced = cleaned.slice(0, 6);
      onChange(sliced);
      const nextFocus = Math.min(5, sliced.length - 1);
      inputRefs.current[nextFocus]?.focus();
      return;
    }

    const nextArr = [...digits];
    nextArr[idx] = cleaned;
    onChange(nextArr.join(''));
    if (cleaned && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleKeyPress = (idx: number, key: string) => {
    if (key === 'Backspace' && !digits[idx] && idx > 0) {
      const nextArr = [...digits];
      nextArr[idx - 1] = '';
      onChange(nextArr.join(''));
      inputRefs.current[idx - 1]?.focus();
    }
  };

  return (
    <View style={styles.row}>
      {digits.map((d, idx) => {
        const isFocused = focusedIdx === idx;
        return (
          <TextInput
            key={idx}
            ref={(el) => {
              inputRefs.current[idx] = el;
            }}
            style={[
              styles.box,
              Boolean(d) && styles.boxFilled,
              isFocused && styles.boxFocused,
              hasError && styles.boxError,
            ]}
            value={d}
            editable={!disabled}
            keyboardType="number-pad"
            maxLength={6}
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            selectTextOnFocus
            onFocus={() => setFocusedIdx(idx)}
            onChangeText={(txt) => handleDigitChange(idx, txt)}
            onKeyPress={({ nativeEvent }) => handleKeyPress(idx, nativeEvent.key)}
          />
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    direction: 'ltr', // OTP digits always read left-to-right even in RTL Arabic UI
  },
  box: {
    flex: 1,
    height: 54,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
    color: COLORS.navy,
  },
  boxFilled: {
    backgroundColor: '#FFFFFF',
    borderColor: COLORS.primary,
  },
  boxFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: COLORS.primaryDark,
    borderWidth: 2,
  },
  boxError: {
    borderColor: COLORS.danger,
    backgroundColor: '#FEF2F2',
  },
});
