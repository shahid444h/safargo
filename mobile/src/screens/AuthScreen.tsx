import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  ImageBackground,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CountryPickerModal } from '../components/CountryPickerModal';
import { LegalSupportModal, LegalTopic } from '../components/LegalSupportModal';
import { OtpCodeInput } from '../components/OtpCodeInput';
import {
  COUNTRY_OPTIONS,
  CountryOption,
  DEFAULT_COUNTRY,
  validatePhoneInput,
} from '../constants/countries';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { COLORS } from '../theme';

const COACH_HERO = require('../../assets/safargo-coach.jpg');
const SAFARGO_LOGO = require('../../assets/icon.png');

type AuthView =
  | 'welcome'
  | 'login'
  | 'register'
  | 'otp_verify'
  | 'email_verify'
  | 'forgot_password';

interface AuthScreenProps {
  initialView?: AuthView;
  isModal?: boolean;
  onCloseModal?: () => void;
}

function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3;
  label: string;
  color: string;
  hasMinLen: boolean;
  hasLetter: boolean;
  hasNumber: boolean;
} {
  const hasMinLen = pw.length >= 8;
  const hasLetter = /[A-Za-z]/.test(pw);
  const hasNumber = /\d/.test(pw);
  const hasSymbolOrUpper = /[A-Z]/.test(pw) && /[^A-Za-z0-9]/.test(pw);
  const checks = [hasMinLen, hasLetter, hasNumber].filter(Boolean).length;

  if (!pw) {
    return { score: 0, label: '', color: '#E2E8F0', hasMinLen, hasLetter, hasNumber };
  }
  if (checks < 3) {
    return {
      score: 1,
      label: 'Weak',
      color: '#EF4444',
      hasMinLen,
      hasLetter,
      hasNumber,
    };
  }
  if (pw.length >= 10 || hasSymbolOrUpper) {
    return {
      score: 3,
      label: 'Strong',
      color: '#0D9488',
      hasMinLen,
      hasLetter,
      hasNumber,
    };
  }
  return {
    score: 2,
    label: 'Fair',
    color: '#F59E0B',
    hasMinLen,
    hasLetter,
    hasNumber,
  };
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialView = 'welcome',
  isModal,
  onCloseModal,
}) => {
  const {
    language,
    setLanguage,
    isRtl,
    loyalty,
    authToken,
    apiBaseUrl,
    backendConnected,
    completeAuthSession,
    updateLoyaltyProfile,
    refreshSync,
    enterGuestExplore,
    loginUnified,
    appCountry,
  } = useApp();

  const [view, setView] = useState<AuthView>(initialView);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [legalTopic, setLegalTopic] = useState<LegalTopic>(null);

  // Country selector state synced to Homepage choice (India +91 default)
  const [country, setCountry] = useState<CountryOption>(
    () => COUNTRY_OPTIONS.find((c) => c.code === appCountry) || DEFAULT_COUNTRY
  );
  useEffect(() => {
    const matched = COUNTRY_OPTIONS.find((c) => c.code === appCountry);
    if (matched) setCountry(matched);
  }, [appCountry]);
  const [countryPickerTarget, setCountryPickerTarget] = useState<
    'login' | 'register' | 'change_phone' | 'forgot' | null
  >(null);

  // Sign In state
  const [loginMethod, setLoginMethod] = useState<'phone' | 'email'>('phone');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [useOtpLogin, setUseOtpLogin] = useState(true);

  // Registration state (5 required fields)
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPw, setRegConfirmPw] = useState('');
  const [showRegPw, setShowRegPw] = useState(false);
  const [showRegConfirmPw, setShowRegConfirmPw] = useState(false);

  // OTP Verification state
  const [otpPurpose, setOtpPurpose] = useState<
    'register_mobile' | 'login_otp' | 'operator_login_otp'
  >('register_mobile');
  const [otpDeliveryChannel, setOtpDeliveryChannel] = useState<'sms' | 'email'>('email');
  const [otpTargetPhone, setOtpTargetPhone] = useState('');
  const [otpPendingEmail, setOtpPendingEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpCountdown, setOtpCountdown] = useState(0);
  const [otpVerifiedAnim] = useState(() => new Animated.Value(0));
  const [otpSuccessDone, setOtpSuccessDone] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [newPhoneDraft, setNewPhoneDraft] = useState('');

  // Email verification state
  const [emailVerifyTarget, setEmailVerifyTarget] = useState(loyalty?.email || '');
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [emailCountdown, setEmailCountdown] = useState(0);
  const [emailVerifiedNow, setEmailVerifiedNow] = useState(Boolean(loyalty?.emailVerified));
  const autoSentEmailRef = useRef<string | null>(null);

  // Forgot Password state
  const [forgotStep, setForgotStep] = useState<'identify' | 'otp' | 'reset' | 'done'>(
    'identify'
  );
  const [forgotMode, setForgotMode] = useState<'phone' | 'email'>('phone');
  const [forgotInput, setForgotInput] = useState('');
  const [forgotTarget, setForgotTarget] = useState('');
  const [forgotMasked, setForgotMasked] = useState('');
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotCountdown, setForgotCountdown] = useState(0);
  const [resetToken, setResetToken] = useState('');
  const [resetNewPw, setResetNewPw] = useState('');
  const [resetConfirmPw, setResetConfirmPw] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  useEffect(() => {
    if (loyalty?.email) {
      setEmailVerifyTarget(loyalty.email);
    }
    setEmailVerifiedNow(Boolean(loyalty?.emailVerified));
  }, [loyalty?.email, loyalty?.emailVerified]);

  // Immediately dispatch verification email when opening Verify Email view from the app
  useEffect(() => {
    const targetEmail = (emailVerifyTarget || loyalty?.email || '').trim().toLowerCase();
    if (
      view !== 'email_verify' ||
      emailVerifiedNow ||
      !targetEmail ||
      emailCountdown > 0 ||
      autoSentEmailRef.current === targetEmail
    ) {
      return;
    }
    autoSentEmailRef.current = targetEmail;
    setErrorMsg('');
    setInfoMsg(`Sending verification code to ${targetEmail}...`);
    setLoading(true);
    safargoApi
      .sendEmailVerification(targetEmail)
      .then((res) => {
        setEmailCountdown(res.resendAfterSeconds || 30);
        setInfoMsg(`Verification email sent to ${res.maskedTarget}.`);
      })
      .catch((err) => {
        setErrorMsg((err as Error).message);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [view, emailVerifyTarget, loyalty?.email, emailVerifiedNow, emailCountdown]);

  useEffect(() => {
    if (otpCountdown <= 0) return;
    const id = setTimeout(() => setOtpCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [otpCountdown]);

  useEffect(() => {
    if (emailCountdown <= 0) return;
    const id = setTimeout(() => setEmailCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [emailCountdown]);

  useEffect(() => {
    if (forgotCountdown <= 0) return;
    const id = setTimeout(() => setForgotCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [forgotCountdown]);

  const regStrength = useMemo(() => evaluatePasswordStrength(regPassword), [regPassword]);
  const resetStrength = useMemo(() => evaluatePasswordStrength(resetNewPw), [resetNewPw]);

  const switchView = (next: AuthView) => {
    setErrorMsg('');
    setInfoMsg('');
    setView(next);
  };

  const formatPhoneFromCountry = (raw: string): { valid: boolean; e164: string; msg?: string } => {
    const res = validatePhoneInput(raw, country);
    if (!res.valid) {
      return {
        valid: false,
        e164: '',
        msg:
          country.code === 'IN'
            ? 'Enter a valid Indian mobile number (e.g. 98765 43210).'
            : country.code === 'SA'
              ? 'Enter a valid Saudi mobile number (e.g. 50 123 4567).'
              : `Enter a valid ${country.name} mobile number.`,
      };
    }
    return { valid: true, e164: res.e164 };
  };

  // --- SIGN IN HANDLER ---
  const handleSignIn = async () => {
    setErrorMsg('');
    setInfoMsg('');
    const rawId = loginIdentifier.trim();
    if (!rawId) {
      setErrorMsg(
        loginMethod === 'phone'
          ? 'Please enter your registered mobile number.'
          : 'Please enter your registered email address.'
      );
      return;
    }

    let resolvedId = rawId;
    if (loginMethod === 'phone' && !rawId.includes('@')) {
      const parsed = formatPhoneFromCountry(rawId);
      if (!parsed.valid) {
        setErrorMsg(parsed.msg || 'Enter a valid mobile number.');
        return;
      }
      resolvedId = parsed.e164;
    }

    if (useOtpLogin) {
      if (loginMethod === 'email') {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(resolvedId)) {
          setErrorMsg('Please enter a valid registered email address.');
          return;
        }
        setLoading(true);
        try {
          const res = await safargoApi.sendOtp({
            target: resolvedId.toLowerCase(),
            channel: 'email',
            purpose: 'login_otp',
          });
          setOtpDeliveryChannel('email');
          setOtpPurpose(
            res.purpose === 'operator_login_otp' ? 'operator_login_otp' : 'login_otp'
          );
          setOtpTargetPhone(res.target);
          setOtpCode('');
          setOtpSuccessDone(false);
          setEditingPhone(false);
          setOtpCountdown(res.resendAfterSeconds || 30);
          switchView('otp_verify');
        } catch (err) {
          setErrorMsg((err as Error).message);
        } finally {
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      try {
        const res = await safargoApi.sendOtp({
          target: resolvedId,
          channel: 'email',
          purpose: 'login_otp',
          countryCode: country.code,
        });
        setOtpDeliveryChannel('email');
        setOtpPurpose(
          res.purpose === 'operator_login_otp' ? 'operator_login_otp' : 'login_otp'
        );
        setOtpTargetPhone(res.target);
        setOtpCode('');
        setOtpSuccessDone(false);
        setEditingPhone(false);
        setOtpCountdown(res.resendAfterSeconds || 30);
        switchView('otp_verify');
      } catch (err) {
        setErrorMsg((err as Error).message);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!loginPassword) {
      setErrorMsg('Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      const loginRes = await loginUnified(resolvedId, loginPassword, rememberMe, true, 'email');
      if (loginRes.verificationRequired && loginRes.target) {
        setOtpDeliveryChannel(loginRes.channel || 'email');
        setOtpPurpose(loginRes.purpose || 'login_otp');
        setOtpTargetPhone(loginRes.target);
        setOtpCode('');
        setOtpSuccessDone(false);
        setEditingPhone(false);
        setOtpCountdown(loginRes.resendAfterSeconds || 30);
        switchView('otp_verify');
        setInfoMsg(
          `Security Email OTP sent to ${loginRes.maskedTarget || loginRes.target}.`
        );
      }
    } catch (err) {
      const e = err as Error & { code?: string; phone?: string; email?: string };
      if (e.code === 'MOBILE_VERIFICATION_REQUIRED' && (e.email || e.phone)) {
        try {
          const otpRes = await safargoApi.sendOtp({
            target: e.email || e.phone || '',
            channel: 'email',
            purpose: 'register_mobile',
            countryCode: country.code,
          });
          setOtpDeliveryChannel('email');
          setOtpPurpose('register_mobile');
          setOtpTargetPhone(otpRes.target);
          setOtpPendingEmail(e.email || otpRes.target || '');
          setOtpCode('');
          setOtpSuccessDone(false);
          setEditingPhone(false);
          setOtpCountdown(otpRes.resendAfterSeconds || 30);
          switchView('otp_verify');
          setInfoMsg(`Please verify the email OTP sent to ${otpRes.maskedTarget || otpRes.target} to activate your account.`);
        } catch (sendErr) {
          setErrorMsg((sendErr as Error).message);
        }
      } else {
        setErrorMsg(e.message || 'Sign in failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  // --- CREATE ACCOUNT HANDLER ---
  const handleRegister = async () => {
    setErrorMsg('');
    setInfoMsg('');

    if (regName.trim().length < 2) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    const phoneRes = formatPhoneFromCountry(regPhone);
    if (!phoneRes.valid) {
      setErrorMsg(phoneRes.msg || 'Enter a valid mobile number.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(regEmail.trim())) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (!regStrength.hasMinLen || !regStrength.hasLetter || !regStrength.hasNumber) {
      setErrorMsg('Password must be at least 8 characters and include a letter and number.');
      return;
    }
    if (regPassword !== regConfirmPw) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await safargoApi.registerPassenger({
        name: regName.trim(),
        phone: phoneRes.e164,
        email: regEmail.trim().toLowerCase(),
        password: regPassword,
        countryCode: country.code,
        requireOtp: true,
        otpChannel: 'email',
      });

      const resolvedChannel = res.otpChannel || 'email';
      const resolvedEmail = res.email || regEmail.trim().toLowerCase();
      setOtpDeliveryChannel(resolvedChannel);
      setOtpPurpose('register_mobile');
      setOtpTargetPhone(
        res.otpTarget || (resolvedChannel === 'email' ? resolvedEmail : res.phone || phoneRes.e164)
      );
      setOtpPendingEmail(resolvedEmail);
      setEmailVerifyTarget(resolvedEmail);
      setEmailVerifiedNow(false);
      setOtpCode('');
      setOtpSuccessDone(false);
      setEditingPhone(false);
      setOtpCountdown(res.resendAfterSeconds || 30);
      switchView('otp_verify');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // --- VERIFY 6-DIGIT MOBILE OTP ---
  const handleVerifyMobileOtp = async () => {
    setErrorMsg('');
    setInfoMsg('');
    if (otpCode.length !== 6) {
      setErrorMsg('Enter the complete 6-digit verification code.');
      return;
    }
    setLoading(true);
    try {
      const res = await safargoApi.verifyOtp({
        target: otpTargetPhone,
        purpose: otpPurpose,
        code: otpCode,
        countryCode: country.code,
      });
      setOtpSuccessDone(true);
      Animated.spring(otpVerifiedAnim, {
        toValue: 1,
        useNativeDriver: true,
      }).start();

      if (res.token && res.role === 'operator' && res.operator) {
        await completeAuthSession({
          role: 'operator',
          token: res.token,
          operator: res.operator,
          buses: res.buses,
          rememberMe,
        });
      } else if (res.token && res.passenger) {
        await completeAuthSession({
          role: 'passenger',
          token: res.token,
          passenger: res.passenger,
          rememberMe: otpPurpose === 'register_mobile' ? true : rememberMe,
        });
        setEmailVerifyTarget(res.passenger.email);
        setEmailVerifiedNow(Boolean(res.passenger.emailVerified));

        // On brand-new registration, briefly celebrate verification then present optional email verification confirmation
        if (otpPurpose === 'register_mobile' && !res.passenger.emailVerified) {
          setTimeout(() => {
            setEmailCountdown(30);
            switchView('email_verify');
          }, 850);
        }
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendMobileOtp = async () => {
    if (otpCountdown > 0) return;
    setErrorMsg('');
    setInfoMsg('');
    setLoading(true);
    try {
      const res = await safargoApi.sendOtp({
        target: otpTargetPhone,
        channel: otpDeliveryChannel,
        purpose: otpPurpose,
        countryCode: otpDeliveryChannel === 'sms' ? country.code : undefined,
      });
      setOtpCountdown(res.resendAfterSeconds || 30);
      setInfoMsg(
        `A fresh 6-digit ${
          otpDeliveryChannel === 'email' ? 'email' : 'SMS'
        } verification code was sent to ${otpTargetPhone}.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveNewMobileNumber = async () => {
    setErrorMsg('');
    const phoneRes = formatPhoneFromCountry(newPhoneDraft);
    if (!phoneRes.valid) {
      setErrorMsg(phoneRes.msg || 'Enter a valid mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await safargoApi.updatePendingPhone(
        otpPendingEmail,
        phoneRes.e164,
        country.code
      );
      const nextChannel = res.otpChannel || 'email';
      setOtpDeliveryChannel(nextChannel);
      setOtpTargetPhone(
        res.otpTarget || (nextChannel === 'email' ? otpPendingEmail : res.phone)
      );
      setOtpCountdown(res.resendAfterSeconds || 30);
      setOtpCode('');
      setEditingPhone(false);
      setInfoMsg(
        nextChannel === 'email'
          ? `Phone updated to ${res.phone}. Verification email sent to ${otpPendingEmail}.`
          : `Verification code sent to updated number ${res.phone}.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // --- EMAIL VERIFICATION HANDLERS ---
  const handleSendEmailCode = async () => {
    const targetEmail = emailVerifyTarget || loyalty?.email || '';
    if (!targetEmail) return;
    setErrorMsg('');
    setInfoMsg('');
    setLoading(true);
    try {
      const res = await safargoApi.sendEmailVerification(targetEmail);
      setEmailCountdown(res.resendAfterSeconds || 30);
      setInfoMsg(`Verification email dispatched to ${res.maskedTarget}.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmailCode = async () => {
    const targetEmail = emailVerifyTarget || loyalty?.email || '';
    if (emailOtpCode.length !== 6) {
      setErrorMsg('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setErrorMsg('');
    setInfoMsg('');
    setLoading(true);
    try {
      const res = await safargoApi.verifyEmailCode(targetEmail, emailOtpCode);
      setEmailVerifiedNow(true);
      if (res.passenger) {
        updateLoyaltyProfile({ ...res.passenger, emailVerified: true });
      }
      await refreshSync();
      setInfoMsg('Your email address is verified.');
      if (isModal && onCloseModal) {
        setTimeout(() => {
          onCloseModal();
        }, 700);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // --- FORGOT PASSWORD HANDLERS ---
  const handleForgotSend = async () => {
    setErrorMsg('');
    setInfoMsg('');
    const raw = forgotInput.trim();
    if (!raw) {
      setErrorMsg('Enter your registered mobile number or email address.');
      return;
    }
    let resolved = raw;
    if (forgotMode === 'phone' && !raw.includes('@')) {
      const parsed = formatPhoneFromCountry(raw);
      if (!parsed.valid) {
        setErrorMsg(parsed.msg || 'Enter a valid mobile number.');
        return;
      }
      resolved = parsed.e164;
    }
    setLoading(true);
    try {
      const res = await safargoApi.forgotPassword(resolved, country.code, 'email');
      setForgotTarget(res.target);
      setForgotMasked(res.maskedTarget);
      setForgotOtp('');
      setForgotCountdown(res.resendAfterSeconds || 30);
      setForgotStep('otp');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotVerifyOtp = async () => {
    if (forgotOtp.length !== 6) {
      setErrorMsg('Enter the 6-digit verification code.');
      return;
    }
    setErrorMsg('');
    setLoading(true);
    try {
      const res = await safargoApi.verifyOtp({
        target: forgotTarget,
        purpose: 'reset_password',
        code: forgotOtp,
        countryCode: country.code,
      });
      setResetToken(res.resetToken || '');
      setForgotStep('reset');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotResetSubmit = async () => {
    setErrorMsg('');
    if (!resetStrength.hasMinLen || !resetStrength.hasLetter || !resetStrength.hasNumber) {
      setErrorMsg('Password must be 8+ characters with at least one letter and one number.');
      return;
    }
    if (resetNewPw !== resetConfirmPw) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await safargoApi.resetPassword(forgotTarget, resetToken, resetNewPw);
      setForgotStep('done');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // ================= VIEW 1: PREMIUM WELCOME SCREEN =================
  if (view === 'welcome') {
    return (
      <View style={[styles.welcomeRoot, isRtl && { direction: 'rtl' }]}>
        <ImageBackground source={COACH_HERO} style={styles.welcomeBg} resizeMode="cover">
          <View style={styles.welcomeGradient}>
            {/* Top Bar */}
            <View style={styles.welcomeTopBar}>
              <View style={styles.brandRow}>
                <Image
                  source={SAFARGO_LOGO}
                  style={{ width: 42, height: 42, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' }}
                />
                <View>
                  <Text style={styles.brandNameLight}>SafarGo</Text>
                  <Text style={styles.brandTagLight}>
                    {country.code === 'SA' ? 'SAUDI INTERCITY · SAR' : 'INDIA INTERCITY · INR'}
                  </Text>
                </View>
              </View>

              <View style={styles.welcomeTopActions}>
                <TouchableOpacity
                  style={styles.langToggle}
                  onPress={() => setLanguage(language === 'en' ? 'ar' : 'en')}
                >
                  <Ionicons name="globe-outline" size={15} color="#FFFFFF" />
                  <Text style={styles.langToggleTxt}>
                    {language === 'ar' ? 'EN' : 'العربية'}
                  </Text>
                </TouchableOpacity>
                {isModal && onCloseModal && (
                  <TouchableOpacity style={styles.modalClosePill} onPress={onCloseModal}>
                    <Ionicons name="close" size={18} color="#FFFFFF" />
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Bottom Hero Content */}
            <View style={styles.welcomeHeroContent}>
              <View style={styles.saudiOriginBadge}>
                <Text style={{ fontSize: 14 }}>{country.flag}</Text>
                <Text style={styles.saudiOriginText}>
                  {country.code === 'SA'
                    ? 'Saudi Arabia Intercity Network'
                    : 'India Intercity & Express Network'}
                </Text>
              </View>

              <Text style={styles.welcomeTitle}>
                {language === 'ar'
                  ? 'كل رحلة تبدأ مع سفار جو'
                  : 'Every Journey Starts With SafarGo'}
              </Text>
              <Text style={styles.welcomeSub}>
                {language === 'ar'
                  ? 'اكتشف الوجهات، اختر مقعدك المفضل، وتابع رحلتك لحظة بلحظة.'
                  : 'Discover destinations. Find your perfect bus. Travel comfortably with SafarGo.'}
              </Text>

              <View style={styles.welcomeCtaGroup}>
                <TouchableOpacity
                  style={styles.primaryCtaBtn}
                  onPress={() => switchView('register')}
                  activeOpacity={0.9}
                >
                  <Text style={styles.primaryCtaText}>Create Account</Text>
                  <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryGlassBtn}
                  onPress={() => switchView('login')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.secondaryGlassText}>Sign In</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.exploreGuestLink}
                  onPress={() => (isModal && onCloseModal ? onCloseModal() : enterGuestExplore())}
                >
                  <Ionicons name="compass-outline" size={16} color="#99F6E4" />
                  <Text style={styles.exploreGuestText}>Explore Bus Routes First</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.welcomeFooterLinks}>
                <TouchableOpacity onPress={() => setLegalTopic('terms')}>
                  <Text style={styles.legalLinkLight}>Terms</Text>
                </TouchableOpacity>
                <Text style={styles.legalDot}>·</Text>
                <TouchableOpacity onPress={() => setLegalTopic('privacy')}>
                  <Text style={styles.legalLinkLight}>Privacy</Text>
                </TouchableOpacity>
                <Text style={styles.legalDot}>·</Text>
                <TouchableOpacity onPress={() => setLegalTopic('support')}>
                  <Text style={styles.legalLinkLight}>Help Center</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </ImageBackground>

        <LegalSupportModal topic={legalTopic} onClose={() => setLegalTopic(null)} />
      </View>
    );
  }

  // Reusable Compact Scenic Header for Form Screens
  const renderFormHeader = (title: string, subtitle: string, backTo: AuthView = 'welcome') => (
    <ImageBackground source={COACH_HERO} style={styles.formHeaderBg} resizeMode="cover">
      <View style={styles.formHeaderOverlay}>
        <View style={styles.formHeaderTop}>
          <TouchableOpacity
            style={styles.backCircleBtn}
            onPress={() =>
              isModal && (view === 'login' || view === 'email_verify') && onCloseModal
                ? onCloseModal()
                : switchView(backTo)
            }
          >
            <Ionicons name={isRtl ? 'arrow-forward' : 'arrow-back'} size={19} color="#FFFFFF" />
          </TouchableOpacity>

          <View style={styles.headerRightRow}>
            <TouchableOpacity
              style={styles.langToggle}
              onPress={() => setLanguage(language === 'en' ? 'ar' : 'en')}
            >
              <Text style={styles.langToggleTxt}>{language === 'ar' ? 'EN' : 'عربي'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.langToggle}
              onPress={() => setLegalTopic('support')}
            >
              <Ionicons name="help-circle-outline" size={16} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.formHeaderCopy}>
          <Text style={styles.formHeaderBrand}>SafarGo {DEFAULT_COUNTRY.flag}</Text>
          <Text style={styles.formHeaderTitle}>{title}</Text>
          <Text style={styles.formHeaderSub}>{subtitle}</Text>
        </View>
      </View>
    </ImageBackground>
  );

  const renderPhoneInputBox = (
    value: string,
    onChangeText: (v: string) => void,
    pickerTarget: 'login' | 'register' | 'change_phone' | 'forgot'
  ) => (
    <View style={styles.phoneRow}>
      <TouchableOpacity
        style={styles.countryTrigger}
        onPress={() => setCountryPickerTarget(pickerTarget)}
      >
        <Text style={styles.countryFlag}>{country.flag}</Text>
        <Text style={styles.countryDial}>{country.dialCode}</Text>
        <Ionicons name="chevron-down" size={14} color={COLORS.textMuted} />
      </TouchableOpacity>
      <TextInput
        style={styles.phoneTextInput}
        placeholder={country.samplePlaceholder}
        placeholderTextColor="#64748B"
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        value={value}
        onChangeText={onChangeText}
      />
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={[styles.screenRoot, isRtl && { direction: 'rtl' }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.formScrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {view === 'login' &&
          renderFormHeader(
            'Welcome Back',
            'Sign in with your mobile number or email to manage journeys.'
          )}
        {view === 'register' &&
          renderFormHeader(
            'Create SafarGo Account',
            'India & international bus booking in seconds.',
            'welcome'
          )}
        {view === 'otp_verify' &&
          renderFormHeader(
            otpDeliveryChannel === 'email'
              ? 'Verify Email OTP'
              : 'Verify Your Mobile Number',
            `We've sent a 6-digit verification code to ${otpTargetPhone}.`,
            otpPurpose === 'register_mobile' ? 'register' : 'login'
          )}
        {view === 'email_verify' &&
          renderFormHeader(
            'Confirm Your Email',
            `Verify ${emailVerifyTarget} for e-tickets & booking receipts.`,
            'welcome'
          )}
        {view === 'forgot_password' &&
          renderFormHeader(
            'Password Recovery',
            'Verify your identity to securely reset your password.',
            'login'
          )}

        <View style={styles.sheetCard}>
          {/* Sync / Status Line */}
          <View style={styles.statusStrip}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: backendConnected ? '#10B981' : '#EF4444' },
              ]}
            />
            <Text style={styles.statusStripTxt}>
              {backendConnected ? 'Connected • Instant Booking Active' : 'Connection Unavailable • Check Internet'}
            </Text>
          </View>

          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Ionicons name="alert-circle" size={18} color="#B91C1C" />
              <Text style={styles.errorBannerTxt}>{errorMsg}</Text>
            </View>
          ) : null}

          {infoMsg ? (
            <View style={styles.infoBanner}>
              <Ionicons name="checkmark-circle" size={18} color="#0F766E" />
              <Text style={styles.infoBannerTxt}>{infoMsg}</Text>
            </View>
          ) : null}

          {/* ================= VIEW 2: SIGN IN ================= */}
          {view === 'login' && (
            <View style={styles.formGap}>
              <View style={styles.segmentTabs}>
                <TouchableOpacity
                  style={[styles.segmentBtn, loginMethod === 'phone' && styles.segmentBtnActive]}
                  onPress={() => {
                    setLoginMethod('phone');
                    setLoginIdentifier('');
                    setErrorMsg('');
                  }}
                >
                  <Ionicons
                    name="call-outline"
                    size={15}
                    color={loginMethod === 'phone' ? COLORS.navy : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.segmentText,
                      loginMethod === 'phone' && styles.segmentTextActive,
                    ]}
                  >
                    Mobile ({country.dialCode})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segmentBtn, loginMethod === 'email' && styles.segmentBtnActive]}
                  onPress={() => {
                    setLoginMethod('email');
                    setLoginIdentifier('');
                    setErrorMsg('');
                  }}
                >
                  <Ionicons
                    name="mail-outline"
                    size={15}
                    color={loginMethod === 'email' ? COLORS.navy : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.segmentText,
                      loginMethod === 'email' && styles.segmentTextActive,
                    ]}
                  >
                    Email Address
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>
                  {loginMethod === 'phone' ? 'Mobile Number' : 'Email Address'}
                </Text>
                {loginMethod === 'phone' ? (
                  renderPhoneInputBox(loginIdentifier, setLoginIdentifier, 'login')
                ) : (
                  <View style={styles.inputBox}>
                    <Ionicons name="mail-outline" size={18} color="#94A3B8" />
                    <TextInput
                      style={styles.textInput}
                      placeholder="name@example.com"
                      placeholderTextColor="#64748B"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={loginIdentifier}
                      onChangeText={setLoginIdentifier}
                    />
                  </View>
                )}
              </View>

              {!useOtpLogin && (
                <View style={styles.fieldBlock}>
                  <View style={styles.labelRow}>
                    <Text style={styles.fieldLabel}>Password</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setForgotStep('identify');
                        setForgotMode(loginMethod);
                        setForgotInput(loginIdentifier);
                        switchView('forgot_password');
                      }}
                    >
                      <Text style={styles.linkText}>Forgot Password?</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.inputBox}>
                    <Ionicons name="lock-closed-outline" size={18} color="#94A3B8" />
                    <TextInput
                      style={styles.textInput}
                      placeholder="Enter your password"
                      placeholderTextColor="#64748B"
                      secureTextEntry={!showLoginPw}
                      value={loginPassword}
                      onChangeText={setLoginPassword}
                    />
                    <TouchableOpacity onPress={() => setShowLoginPw((v) => !v)} hitSlop={8}>
                      <Ionicons
                        name={showLoginPw ? 'eye-off-outline' : 'eye-outline'}
                        size={19}
                        color="#64748B"
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <View style={styles.rememberRow}>
                <TouchableOpacity
                  style={styles.rememberLeft}
                  onPress={() => setRememberMe((r) => !r)}
                >
                  <Ionicons
                    name={rememberMe ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={rememberMe ? COLORS.primary : '#94A3B8'}
                  />
                  <Text style={styles.rememberTxt}>Remember me</Text>
                </TouchableOpacity>

                <TouchableOpacity onPress={() => setUseOtpLogin((v) => !v)}>
                  <Text style={styles.linkText}>
                    {useOtpLogin ? 'Sign in with Password' : 'Sign in with Email OTP'}
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={[styles.primarySubmitBtn, loading && { opacity: 0.7 }]}
                onPress={handleSignIn}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primarySubmitText}>
                    {useOtpLogin
                      ? 'SEND EMAIL SIGN-IN OTP'
                      : 'CONTINUE & VERIFY EMAIL OTP'}
                  </Text>
                )}
              </TouchableOpacity>

              <View style={styles.bottomSwitchRow}>
                <Text style={styles.mutedSwitch}>New to SafarGo? </Text>
                <TouchableOpacity onPress={() => switchView('register')}>
                  <Text style={styles.linkTextBold}>Create an Account</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ================= VIEW 3: CREATE ACCOUNT (5 FIELDS) ================= */}
          {view === 'register' && (
            <View style={styles.formGap}>
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Full Name *</Text>
                <View style={styles.inputBox}>
                  <Ionicons name="person-outline" size={18} color="#94A3B8" />
                  <TextInput
                    style={styles.textInput}
                    placeholder="e.g. Abdullah Al-Mansoor"
                    placeholderTextColor="#64748B"
                    autoCapitalize="words"
                    value={regName}
                    onChangeText={setRegName}
                  />
                </View>
              </View>

              <View style={styles.fieldBlock}>
                <View style={styles.labelRow}>
                  <Text style={styles.fieldLabel}>
                    Mobile Number ({country.name} {country.dialCode}) *
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748B' }}>
                    Trip &amp; Alert Contact
                  </Text>
                </View>
                {renderPhoneInputBox(regPhone, setRegPhone, 'register')}
              </View>

              <View style={styles.fieldBlock}>
                <View style={styles.labelRow}>
                  <Text style={styles.fieldLabel}>Email Address *</Text>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#0F766E' }}>
                    Email OTP Required
                  </Text>
                </View>
                <View style={styles.inputBox}>
                  <Ionicons name="mail-outline" size={18} color="#94A3B8" />
                  <TextInput
                    style={styles.textInput}
                    placeholder="you@example.com"
                    placeholderTextColor="#64748B"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={regEmail}
                    onChangeText={setRegEmail}
                  />
                </View>
              </View>

              <View style={styles.fieldBlock}>
                <View style={styles.labelRow}>
                  <Text style={styles.fieldLabel}>Password *</Text>
                  {regStrength.label ? (
                    <Text style={[styles.strengthLabel, { color: regStrength.color }]}>
                      {regStrength.label}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.inputBox}>
                  <Ionicons name="lock-closed-outline" size={18} color="#94A3B8" />
                  <TextInput
                    style={styles.textInput}
                    placeholder="Create a strong password"
                    placeholderTextColor="#64748B"
                    secureTextEntry={!showRegPw}
                    value={regPassword}
                    onChangeText={setRegPassword}
                  />
                  <TouchableOpacity onPress={() => setShowRegPw((v) => !v)} hitSlop={8}>
                    <Ionicons
                      name={showRegPw ? 'eye-off-outline' : 'eye-outline'}
                      size={19}
                      color="#64748B"
                    />
                  </TouchableOpacity>
                </View>

                {regPassword.length > 0 && (
                  <View style={styles.strengthWrap}>
                    <View style={styles.strengthTrack}>
                      {[1, 2, 3].map((step) => (
                        <View
                          key={step}
                          style={[
                            styles.strengthSegment,
                            {
                              backgroundColor:
                                regStrength.score >= step ? regStrength.color : '#E2E8F0',
                            },
                          ]}
                        />
                      ))}
                    </View>
                    <View style={styles.pwChecklist}>
                      <Text style={regStrength.hasMinLen ? styles.chkPass : styles.chkPend}>
                        {regStrength.hasMinLen ? '✓' : '○'} 8+ chars
                      </Text>
                      <Text style={regStrength.hasLetter ? styles.chkPass : styles.chkPend}>
                        {regStrength.hasLetter ? '✓' : '○'} Letter
                      </Text>
                      <Text style={regStrength.hasNumber ? styles.chkPass : styles.chkPend}>
                        {regStrength.hasNumber ? '✓' : '○'} Number
                      </Text>
                    </View>
                  </View>
                )}
              </View>

              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>Confirm Password *</Text>
                <View style={styles.inputBox}>
                  <Ionicons name="shield-checkmark-outline" size={18} color="#94A3B8" />
                  <TextInput
                    style={styles.textInput}
                    placeholder="Re-enter your password"
                    placeholderTextColor="#64748B"
                    secureTextEntry={!showRegConfirmPw}
                    value={regConfirmPw}
                    onChangeText={setRegConfirmPw}
                  />
                  <TouchableOpacity onPress={() => setShowRegConfirmPw((v) => !v)} hitSlop={8}>
                    <Ionicons
                      name={showRegConfirmPw ? 'eye-off-outline' : 'eye-outline'}
                      size={19}
                      color="#64748B"
                    />
                  </TouchableOpacity>
                </View>
                {regConfirmPw.length > 0 && (
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: regPassword === regConfirmPw ? '#0F766E' : '#DC2626',
                    }}
                  >
                    {regPassword === regConfirmPw
                      ? '✓ Passwords match'
                      : 'Passwords do not match'}
                  </Text>
                )}
              </View>

              <TouchableOpacity
                style={[styles.primarySubmitBtn, loading && { opacity: 0.7 }]}
                onPress={handleRegister}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primarySubmitText}>CREATE ACCOUNT</Text>
                )}
              </TouchableOpacity>

              <Text style={styles.termsSentence}>
                By creating an account, you agree to our{' '}
                <Text style={styles.inlineLink} onPress={() => setLegalTopic('terms')}>
                  Terms &amp; Conditions
                </Text>{' '}
                and{' '}
                <Text style={styles.inlineLink} onPress={() => setLegalTopic('privacy')}>
                  Privacy Policy
                </Text>
                .
              </Text>

              <View style={styles.bottomSwitchRow}>
                <Text style={styles.mutedSwitch}>Already have an account? </Text>
                <TouchableOpacity onPress={() => switchView('login')}>
                  <Text style={styles.linkTextBold}>Sign In</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ================= VIEW 4: MOBILE OTP VERIFICATION ================= */}
          {view === 'otp_verify' && (
            <View style={styles.formGap}>
              {otpSuccessDone ? (
                <Animated.View
                  style={[
                    styles.verifiedSuccessCard,
                    {
                      transform: [
                        {
                          scale: otpVerifiedAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0.85, 1],
                          }),
                        },
                      ],
                    },
                  ]}
                >
                  <Ionicons name="checkmark-circle" size={56} color="#0D9488" />
                  <Text style={styles.verifiedSuccessTitle}>
                    {otpDeliveryChannel === 'email' ? 'Email OTP Verified!' : 'Mobile Verified!'}
                  </Text>
                  <Text style={styles.verifiedSuccessSub}>
                    {otpTargetPhone} is confirmed and activated on SafarGo.
                  </Text>
                </Animated.View>
              ) : (
                <>
                  <Text style={styles.otpInstruction}>
                    Enter the 6-digit {otpDeliveryChannel === 'email' ? 'email' : 'SMS'} code sent to{' '}
                    <Text style={{ fontWeight: '800', color: COLORS.navy }}>
                      {otpDeliveryChannel === 'email' ? '' : `${country.flag} `}
                      {otpTargetPhone}
                    </Text>
                  </Text>

                  <OtpCodeInput
                    value={otpCode}
                    onChange={setOtpCode}
                    hasError={Boolean(errorMsg)}
                    disabled={loading}
                  />

                  <TouchableOpacity
                    style={[
                      styles.primarySubmitBtn,
                      (loading || otpCode.length !== 6) && { opacity: 0.72 },
                    ]}
                    onPress={handleVerifyMobileOtp}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primarySubmitText}>
                        {otpDeliveryChannel === 'email'
                          ? 'VERIFY & SIGN IN'
                          : otpPurpose === 'register_mobile'
                          ? 'VERIFY MOBILE NUMBER'
                          : 'VERIFY & SIGN IN'}
                      </Text>
                    )}
                  </TouchableOpacity>

                  <View style={styles.otpActionsBar}>
                    <TouchableOpacity
                      disabled={otpCountdown > 0 || loading}
                      onPress={handleResendMobileOtp}
                    >
                      <Text
                        style={[
                          styles.linkTextBold,
                          otpCountdown > 0 && { color: COLORS.textMuted },
                        ]}
                      >
                        {otpCountdown > 0
                          ? `Resend OTP in ${otpCountdown}s`
                          : 'Resend Verification Code'}
                      </Text>
                    </TouchableOpacity>

                    {otpPurpose === 'register_mobile' && (
                      <TouchableOpacity onPress={() => setEditingPhone((v) => !v)}>
                        <Text style={styles.linkText}>Change Mobile Number</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {editingPhone && (
                    <View style={styles.changePhoneBox}>
                      <Text style={styles.fieldLabel}>Update Mobile Number</Text>
                      {renderPhoneInputBox(newPhoneDraft, setNewPhoneDraft, 'change_phone')}
                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        <TouchableOpacity
                          style={styles.cancelSmallBtn}
                          onPress={() => setEditingPhone(false)}
                        >
                          <Text style={{ fontWeight: '700', color: COLORS.textMuted }}>
                            Cancel
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.saveSmallBtn}
                          onPress={handleSaveNewMobileNumber}
                          disabled={loading}
                        >
                          <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>
                            Send Code to New Number
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </>
              )}
            </View>
          )}

          {/* ================= VIEW 5: EMAIL VERIFICATION ================= */}
          {view === 'email_verify' && (
            <View style={styles.formGap}>
              <View style={styles.verifyStatusCard}>
                <View style={styles.verifyBadgeRow}>
                  <Ionicons name="checkmark-circle" size={18} color="#0D9488" />
                  <Text style={{ fontWeight: '700', color: '#0F766E' }}>
                    Mobile Number Verified ({otpTargetPhone || loyalty?.phone})
                  </Text>
                </View>
                <View style={styles.verifyBadgeRow}>
                  <Ionicons
                    name={emailVerifiedNow ? 'checkmark-circle' : 'mail-unread-outline'}
                    size={18}
                    color={emailVerifiedNow ? '#0D9488' : '#D97706'}
                  />
                  <Text
                    style={{
                      fontWeight: '700',
                      color: emailVerifiedNow ? '#0F766E' : '#B45309',
                    }}
                  >
                    Email Status:{' '}
                    {emailVerifiedNow ? 'Verified' : 'Pending Verification'}
                  </Text>
                </View>
              </View>

              {!emailVerifiedNow && (
                <>
                  <Text style={styles.otpInstruction}>
                    Enter the 6-digit email verification code sent to{' '}
                    <Text style={{ fontWeight: '800', color: COLORS.navy }}>
                      {emailVerifyTarget || loyalty?.email}
                    </Text>
                  </Text>

                  <OtpCodeInput
                    value={emailOtpCode}
                    onChange={setEmailOtpCode}
                    hasError={Boolean(errorMsg)}
                    disabled={loading}
                  />

                  <TouchableOpacity
                    style={[styles.primarySubmitBtn, loading && { opacity: 0.7 }]}
                    onPress={handleVerifyEmailCode}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primarySubmitText}>VERIFY EMAIL ADDRESS</Text>
                    )}
                  </TouchableOpacity>

                  <View style={styles.otpActionsBar}>
                    <TouchableOpacity
                      disabled={emailCountdown > 0 || loading}
                      onPress={handleSendEmailCode}
                    >
                      <Text
                        style={[
                          styles.linkTextBold,
                          emailCountdown > 0 && { color: COLORS.textMuted },
                        ]}
                      >
                        {emailCountdown > 0
                          ? `Resend Email in ${emailCountdown}s`
                          : 'Resend Verification Email'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}

              <TouchableOpacity
                style={
                  emailVerifiedNow ? styles.primarySubmitBtn : styles.secondaryOutlineBtn
                }
                onPress={() => {
                  if (authToken) {
                    if (isModal && onCloseModal) onCloseModal();
                  } else {
                    switchView('login');
                  }
                }}
              >
                <Text
                  style={
                    emailVerifiedNow
                      ? styles.primarySubmitText
                      : { color: COLORS.navy, fontWeight: '800', fontSize: 14.5 }
                  }
                >
                  {emailVerifiedNow
                    ? 'CONTINUE TO SAFARGO'
                    : 'Verify Later & Continue to SafarGo'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ================= VIEW 6: FORGOT PASSWORD ================= */}
          {view === 'forgot_password' && (
            <View style={styles.formGap}>
              {forgotStep === 'identify' && (
                <>
                  <View style={styles.segmentTabs}>
                    <TouchableOpacity
                      style={[
                        styles.segmentBtn,
                        forgotMode === 'phone' && styles.segmentBtnActive,
                      ]}
                      onPress={() => {
                        setForgotMode('phone');
                        setForgotInput('');
                      }}
                    >
                      <Text
                        style={[
                          styles.segmentText,
                          forgotMode === 'phone' && styles.segmentTextActive,
                        ]}
                      >
                        Mobile ({country.dialCode})
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.segmentBtn,
                        forgotMode === 'email' && styles.segmentBtnActive,
                      ]}
                      onPress={() => {
                        setForgotMode('email');
                        setForgotInput('');
                      }}
                    >
                      <Text
                        style={[
                          styles.segmentText,
                          forgotMode === 'email' && styles.segmentTextActive,
                        ]}
                      >
                        Email Address
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.fieldBlock}>
                    <Text style={styles.fieldLabel}>
                      {forgotMode === 'phone'
                        ? 'Registered Mobile Number'
                        : 'Registered Email Address'}
                    </Text>
                    {forgotMode === 'phone' ? (
                      renderPhoneInputBox(forgotInput, setForgotInput, 'forgot')
                    ) : (
                      <View style={styles.inputBox}>
                        <Ionicons name="mail-outline" size={18} color="#94A3B8" />
                        <TextInput
                          style={styles.textInput}
                          placeholder="name@example.com"
                          placeholderTextColor="#64748B"
                          keyboardType="email-address"
                          autoCapitalize="none"
                          value={forgotInput}
                          onChangeText={setForgotInput}
                        />
                      </View>
                    )}
                  </View>

                  <TouchableOpacity
                    style={[styles.primarySubmitBtn, loading && { opacity: 0.7 }]}
                    onPress={handleForgotSend}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primarySubmitText}>SEND VERIFICATION CODE</Text>
                    )}
                  </TouchableOpacity>
                </>
              )}

              {forgotStep === 'otp' && (
                <>
                  <Text style={styles.otpInstruction}>
                    Enter the 6-digit recovery code sent to{' '}
                    <Text style={{ fontWeight: '800', color: COLORS.navy }}>
                      {forgotMasked}
                    </Text>
                  </Text>
                  <OtpCodeInput
                    value={forgotOtp}
                    onChange={setForgotOtp}
                    hasError={Boolean(errorMsg)}
                    disabled={loading}
                  />
                  <TouchableOpacity
                    style={styles.primarySubmitBtn}
                    onPress={handleForgotVerifyOtp}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primarySubmitText}>VERIFY IDENTITY</Text>
                    )}
                  </TouchableOpacity>
                  <View style={styles.otpActionsBar}>
                    <TouchableOpacity
                      disabled={forgotCountdown > 0 || loading}
                      onPress={handleForgotSend}
                    >
                      <Text
                        style={[
                          styles.linkTextBold,
                          forgotCountdown > 0 && { color: COLORS.textMuted },
                        ]}
                      >
                        {forgotCountdown > 0
                          ? `Resend in ${forgotCountdown}s`
                          : 'Resend Code'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}

              {forgotStep === 'reset' && (
                <>
                  <View style={styles.fieldBlock}>
                    <View style={styles.labelRow}>
                      <Text style={styles.fieldLabel}>New Password *</Text>
                      {resetStrength.label ? (
                        <Text style={[styles.strengthLabel, { color: resetStrength.color }]}>
                          {resetStrength.label}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.inputBox}>
                      <Ionicons name="lock-closed-outline" size={18} color="#94A3B8" />
                      <TextInput
                        style={styles.textInput}
                        placeholder="At least 8 chars (letter + number)"
                        placeholderTextColor="#64748B"
                        secureTextEntry={!showResetPw}
                        value={resetNewPw}
                        onChangeText={setResetNewPw}
                      />
                      <TouchableOpacity onPress={() => setShowResetPw((v) => !v)}>
                        <Ionicons
                          name={showResetPw ? 'eye-off-outline' : 'eye-outline'}
                          size={19}
                          color="#64748B"
                        />
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.fieldBlock}>
                    <Text style={styles.fieldLabel}>Confirm New Password *</Text>
                    <View style={styles.inputBox}>
                      <Ionicons name="shield-checkmark-outline" size={18} color="#94A3B8" />
                      <TextInput
                        style={styles.textInput}
                        placeholder="Re-enter new password"
                        placeholderTextColor="#64748B"
                        secureTextEntry={!showResetPw}
                        value={resetConfirmPw}
                        onChangeText={setResetConfirmPw}
                      />
                    </View>
                  </View>

                  <TouchableOpacity
                    style={styles.primarySubmitBtn}
                    onPress={handleForgotResetSubmit}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primarySubmitText}>UPDATE PASSWORD</Text>
                    )}
                  </TouchableOpacity>
                </>
              )}

              {forgotStep === 'done' && (
                <View style={styles.verifiedSuccessCard}>
                  <Ionicons name="checkmark-circle" size={56} color="#0D9488" />
                  <Text style={styles.verifiedSuccessTitle}>Password Reset Successful</Text>
                  <Text style={styles.verifiedSuccessSub}>
                    You can now sign in securely with your new password.
                  </Text>
                  <TouchableOpacity
                    style={[styles.primarySubmitBtn, { width: '100%', marginTop: 8 }]}
                    onPress={() => {
                      setLoginMethod(forgotMode);
                      setLoginIdentifier(forgotInput);
                      setLoginPassword('');
                      switchView('login');
                    }}
                  >
                    <Text style={styles.primarySubmitText}>GO TO SIGN IN</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Searchable International Country Code Selector (Saudi Arabia +966 default) */}
      <CountryPickerModal
        visible={Boolean(countryPickerTarget)}
        selectedCode={country.code}
        isRtl={isRtl}
        onSelect={(picked) => setCountry(picked)}
        onClose={() => setCountryPickerTarget(null)}
      />

      {/* Terms, Privacy Policy & Support Reader */}
      <LegalSupportModal topic={legalTopic} onClose={() => setLegalTopic(null)} />
    </KeyboardAvoidingView>
  );
};

// Also export helper so any profile card can re-verify default country cleanly
export { COUNTRY_OPTIONS };

const styles = StyleSheet.create({
  welcomeRoot: { flex: 1, backgroundColor: '#070D19' },
  welcomeBg: { flex: 1 },
  welcomeGradient: {
    flex: 1,
    backgroundColor: 'rgba(7, 13, 25, 0.56)',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 18,
    paddingBottom: 28,
  },
  welcomeTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandNameLight: { color: '#FFFFFF', fontSize: 22, fontWeight: '900' },
  brandTagLight: {
    color: '#5EEAD4',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  welcomeTopActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  langToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
  },
  langToggleTxt: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  modalClosePill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcomeHeroContent: { gap: 14 },
  saudiOriginBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 118, 110, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.45)',
  },
  saudiOriginText: { color: '#ECFEFF', fontSize: 12, fontWeight: '700' },
  welcomeTitle: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    lineHeight: 38,
    letterSpacing: -0.5,
  },
  welcomeSub: { color: '#E2E8F0', fontSize: 15, lineHeight: 22 },
  welcomeCtaGroup: { gap: 11, marginTop: 6 },
  primaryCtaBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryCtaText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  secondaryGlassBtn: {
    height: 50,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryGlassText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '800' },
  exploreGuestLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  exploreGuestText: { color: '#99F6E4', fontSize: 13.5, fontWeight: '700' },
  welcomeFooterLinks: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  legalLinkLight: { color: '#CBD5E1', fontSize: 12, fontWeight: '600' },
  legalDot: { color: '#64748B', fontSize: 14 },

  screenRoot: { flex: 1, backgroundColor: '#F8FAFC' },
  formScrollContent: { flexGrow: 1, paddingBottom: 28 },
  formHeaderBg: { minHeight: 205 },
  formHeaderOverlay: {
    minHeight: 205,
    backgroundColor: 'rgba(7, 13, 25, 0.72)',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 34,
    justifyContent: 'space-between',
  },
  formHeaderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  backCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRightRow: { flexDirection: 'row', gap: 8 },
  formHeaderCopy: { gap: 4 },
  formHeaderBrand: {
    color: '#5EEAD4',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  formHeaderTitle: { color: '#FFFFFF', fontSize: 25, fontWeight: '900' },
  formHeaderSub: { color: '#E2E8F0', fontSize: 13.5, lineHeight: 19 },

  sheetCard: {
    marginTop: -20,
    marginHorizontal: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 14,
    shadowColor: '#0F172A',
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 4,
  },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusStripTxt: { fontSize: 11.5, fontWeight: '700', color: '#475569' },

  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
  },
  errorBannerTxt: { flex: 1, color: '#991B1B', fontSize: 13, fontWeight: '600' },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 12,
  },
  infoBannerTxt: { flex: 1, color: '#065F46', fontSize: 13, fontWeight: '600' },

  formGap: { gap: 14 },
  segmentTabs: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 9,
  },
  segmentBtnActive: { backgroundColor: '#FFFFFF' },
  segmentText: { fontSize: 13, fontWeight: '700', color: COLORS.textMuted },
  segmentTextActive: { color: COLORS.navy },

  fieldBlock: { gap: 6 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fieldLabel: { fontSize: 12.5, fontWeight: '700', color: '#334155' },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 13,
  },
  textInput: { flex: 1, fontSize: 14.5, color: COLORS.navy, fontWeight: '500' },

  phoneRow: { flexDirection: 'row', gap: 8, direction: 'ltr' },
  countryTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 48,
    paddingHorizontal: 11,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  countryFlag: { fontSize: 20 },
  countryDial: { fontSize: 14, fontWeight: '800', color: COLORS.navy },
  phoneTextInput: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 13,
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.navy,
  },

  rememberRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rememberLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rememberTxt: { fontSize: 13, color: '#475569', fontWeight: '600' },
  linkText: { fontSize: 12.5, color: COLORS.primaryDark, fontWeight: '700' },
  linkTextBold: { fontSize: 13.5, color: COLORS.primaryDark, fontWeight: '800' },

  strengthLabel: { fontSize: 12, fontWeight: '800' },
  strengthWrap: { gap: 6, marginTop: 2 },
  strengthTrack: { flexDirection: 'row', gap: 5 },
  strengthSegment: { flex: 1, height: 4, borderRadius: 99 },
  pwChecklist: { flexDirection: 'row', gap: 12 },
  chkPass: { fontSize: 11.5, fontWeight: '700', color: '#0F766E' },
  chkPend: { fontSize: 11.5, fontWeight: '600', color: '#94A3B8' },

  primarySubmitBtn: {
    height: 50,
    borderRadius: 13,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primarySubmitText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '800', letterSpacing: 0.4 },
  secondaryOutlineBtn: {
    height: 48,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  termsSentence: {
    fontSize: 12,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 18,
  },
  inlineLink: { color: COLORS.primaryDark, fontWeight: '700', textDecorationLine: 'underline' },
  bottomSwitchRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 6,
  },
  mutedSwitch: { fontSize: 13.5, color: COLORS.textMuted },

  otpInstruction: { fontSize: 13.5, color: '#475569', lineHeight: 20, textAlign: 'center' },
  otpActionsBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  changePhoneBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  cancelSmallBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
  },
  saveSmallBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
  },
  verifiedSuccessCard: {
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  verifiedSuccessTitle: { fontSize: 20, fontWeight: '900', color: COLORS.navy },
  verifiedSuccessSub: { fontSize: 13.5, color: COLORS.textMuted, textAlign: 'center' },

  verifyStatusCard: {
    padding: 12,
    borderRadius: 13,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  verifyBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
