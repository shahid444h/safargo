import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bus,
  CheckCircle2,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Lock,
  Mail,
  MapPinned,
  ShieldCheck,
  Sparkles,
  TicketCheck,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  getRememberedOperatorEmail,
  setOperatorToken,
  setRememberedOperatorEmail,
  webApi,
} from '../api';
import coachHeroImg from '../assets/safargo-coach.jpg';

const COUNTRY_DIALS = [
  { code: 'IN', label: '🇮🇳 India (+91)', dial: '+91' },
  { code: 'SA', label: '🇸🇦 Saudi Arabia (+966)', dial: '+966' },
  { code: 'AE', label: '🇦🇪 UAE (+971)', dial: '+971' },
  { code: 'KW', label: '🇰🇼 Kuwait (+965)', dial: '+965' },
  { code: 'QA', label: '🇶🇦 Qatar (+974)', dial: '+974' },
  { code: 'BH', label: '🇧🇭 Bahrain (+973)', dial: '+973' },
  { code: 'OM', label: '🇴🇲 Oman (+968)', dial: '+968' },
  { code: 'EG', label: '🇪🇬 Egypt (+20)', dial: '+20' },
  { code: 'PK', label: '🇵🇰 Pakistan (+92)', dial: '+92' },
  { code: 'GB', label: '🇬🇧 UK (+44)', dial: '+44' },
  { code: 'US', label: '🇺🇸 US (+1)', dial: '+1' },
];

const AMENITY_OPTIONS = [
  'Wi-Fi',
  'AC',
  'USB-C Power',
  'Live GPS',
  'Recliner',
  'Sleeper Berth',
  'Blanket & Water',
];

interface OperatorAuthScreenProps {
  onAuthenticated: (token: string, operator: any) => void;
}

type AuthViewMode = 'login' | 'signup' | 'forgot';

export const OperatorAuthScreen: React.FC<OperatorAuthScreenProps> = ({
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthViewMode>('login');
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);

  // Login State (Password + SMS OTP OR Email OTP)
  const [loginEmail, setLoginEmail] = useState(() => getRememberedOperatorEmail());
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loginViaEmailOtp, setLoginViaEmailOtp] = useState(false);
  const [loginOtpChannel, setLoginOtpChannel] = useState<'sms' | 'email'>('email');
  const [loginOtpStep, setLoginOtpStep] = useState<'credentials' | 'otp'>('credentials');
  const [loginOtpTarget, setLoginOtpTarget] = useState('');
  const [loginOtpMasked, setLoginOtpMasked] = useState('');
  const [loginOtpCode, setLoginOtpCode] = useState('');
  const [loginOtpResendSec, setLoginOtpResendSec] = useState(0);

  // Forgot Password State
  const [forgotStep, setForgotStep] = useState<'identify' | 'otp' | 'new_password'>(
    'identify'
  );
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotTarget, setForgotTarget] = useState('');
  const [forgotMaskedTarget, setForgotMaskedTarget] = useState('');
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotResendSec, setForgotResendSec] = useState(0);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);

  // Onboarding Signup State (4-Step Flow with SMS OTP Verification)
  const [onboardStep, setOnboardStep] = useState<1 | 2 | 3 | 4>(1);
  const [showRegPw, setShowRegPw] = useState(false);
  const [showRegConfirmPw, setShowRegConfirmPw] = useState(false);
  const [regCountryCode, setRegCountryCode] = useState('IN');
  const [regOtpCode, setRegOtpCode] = useState('');
  const [regOtpTarget, setRegOtpTarget] = useState('');
  const [regOtpMasked, setRegOtpMasked] = useState('');
  const [regOtpResendSec, setRegOtpResendSec] = useState(0);
  const [regForm, setRegForm] = useState({
    name: '',
    code: '',
    hqCity: 'Hyderabad',
    phone: '',
    contactEmail: '',
    loginEmail: '',
    password: '',
    confirmPassword: '',
    licenseNumber: '',
    taxId: '',
    fleetType: 'Volvo B11R / BharatBenz Multi-Axle Coach',
    fleetSize: '12',
    currency: 'INR',
    amenities: ['Wi-Fi', 'AC', 'USB-C Power', 'Live GPS'],
    complianceAccepted: true,
  });

  useEffect(() => {
    if (regOtpResendSec <= 0) return;
    const t = setTimeout(() => setRegOtpResendSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [regOtpResendSec]);

  useEffect(() => {
    if (loginOtpResendSec <= 0) return;
    const t = setTimeout(() => setLoginOtpResendSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [loginOtpResendSec]);

  useEffect(() => {
    if (forgotResendSec <= 0) return;
    const t = setTimeout(() => setForgotResendSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [forgotResendSec]);

  useEffect(() => {
    if (!showSupportModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSupportModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSupportModal]);

  const switchMode = (next: AuthViewMode) => {
    setMode(next);
    setAuthError('');
    setAuthSuccess('');
    setLoginOtpStep('credentials');
    setLoginOtpCode('');
    if (next === 'forgot') {
      setForgotStep('identify');
      setForgotIdentifier(loginEmail || '');
      setForgotOtp('');
      setResetToken('');
      setNewPassword('');
      setConfirmNewPassword('');
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    if (!loginEmail.trim()) {
      setAuthError('Please enter your operator email address or code.');
      return;
    }

    if (loginViaEmailOtp) {
      setLoading(true);
      try {
        const res = await webApi.sendSmsOtp(
          loginEmail.trim(),
          'operator_login_otp',
          'IN',
          'email'
        );
        setLoginOtpChannel('email');
        setLoginOtpTarget(res.target);
        setLoginOtpMasked(res.maskedTarget);
        setLoginOtpCode('');
        setLoginOtpResendSec(res.resendAfterSeconds || 30);
        setLoginOtpStep('otp');
        setAuthSuccess(`6-digit Email OTP sent to ${res.maskedTarget}.`);
      } catch (err) {
        setAuthError((err as Error).message || 'Unable to send email OTP.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!loginPassword) {
      setAuthError('Please enter your operator email (or code) and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await webApi.loginOperator(loginEmail.trim(), loginPassword, true, 'email');
      if ('verificationRequired' in res && res.verificationRequired) {
        setLoginOtpChannel(res.channel || 'email');
        setLoginOtpTarget(res.target);
        setLoginOtpMasked(res.maskedTarget);
        setLoginOtpCode('');
        setLoginOtpResendSec(res.resendAfterSeconds || 30);
        setLoginOtpStep('otp');
        setAuthSuccess(
          `6-digit ${(res.channel || 'email') === 'email' ? 'Email' : 'SMS'} OTP sent to ${res.maskedTarget}.`
        );
        return;
      }
      setOperatorToken(res.token, rememberMe);
      setRememberedOperatorEmail(rememberMe ? loginEmail.trim() : null);
      setAuthSuccess('Signed in! Loading your SafarGo Fleet Console...');
      setLoginPassword('');
      onAuthenticated(res.token, res.operator);
    } catch (err) {
      setAuthError((err as Error).message || 'Invalid operator credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    const cleanOtp = loginOtpCode.replace(/\s+/g, '');
    if (cleanOtp.length !== 6) {
      setAuthError('Enter the 6-digit verification code.');
      return;
    }
    setLoading(true);
    try {
      const verified = await webApi.verifySmsOtp(
        loginOtpTarget,
        'operator_login_otp',
        cleanOtp
      );
      if (!verified.verified || !verified.token || !verified.operator) {
        throw new Error('OTP verification did not return a valid session.');
      }
      setOperatorToken(verified.token, rememberMe);
      setRememberedOperatorEmail(rememberMe ? loginEmail.trim() : null);
      setAuthSuccess('Email OTP verified! Loading your SafarGo Fleet Console...');
      setLoginPassword('');
      onAuthenticated(verified.token, verified.operator);
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendLoginOtp = async () => {
    if (loginOtpResendSec > 0 || !loginOtpTarget) return;
    setAuthError('');
    setAuthSuccess('');
    setLoading(true);
    try {
      const res = await webApi.sendSmsOtp(
        loginOtpTarget,
        'operator_login_otp',
        'IN',
        loginOtpChannel
      );
      setLoginOtpResendSec(res.resendAfterSeconds || 30);
      setAuthSuccess(
        `Fresh ${loginOtpChannel === 'email' ? 'Email' : 'SMS'} OTP sent to ${res.maskedTarget}.`
      );
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    if (!forgotIdentifier.trim()) {
      setAuthError('Enter your registered operator email or operator code.');
      return;
    }
    setLoading(true);
    try {
      const res = await webApi.forgotOperatorPassword(forgotIdentifier.trim());
      setForgotTarget(res.target);
      setForgotMaskedTarget(res.maskedTarget);
      setForgotResendSec(res.resendAfterSeconds || 30);
      setForgotStep('otp');
      setAuthSuccess(`Verification code sent to ${res.maskedTarget}.`);
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    if (forgotOtp.replace(/\s+/g, '').length !== 6) {
      setAuthError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setLoading(true);
    try {
      const res = await webApi.verifyPasswordResetOtp(
        forgotTarget,
        forgotOtp.replace(/\s+/g, '')
      );
      setResetToken(res.resetToken);
      setForgotStep('new_password');
      setAuthSuccess('Identity verified. Create your new operator password below.');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setAuthError(
        'Password must be at least 8 characters with both letters and numbers.'
      );
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await webApi.resetOperatorPassword(forgotTarget, resetToken, newPassword);
      setLoginEmail(forgotTarget);
      setLoginPassword('');
      setMode('login');
      setAuthSuccess('Password updated cleanly. You can now sign in with your new password.');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const sendSignupEmailOtp = async () => {
    setAuthError('');
    setAuthSuccess('');
    const signupEmail = (regForm.loginEmail || regForm.contactEmail || '').trim().toLowerCase();
    if (!signupEmail || !signupEmail.includes('@')) {
      setAuthError('Enter a valid official or portal login email address first.');
      setOnboardStep(1);
      return;
    }
    setLoading(true);
    try {
      const otpRes = await webApi.sendSmsOtp(
        signupEmail,
        'operator_signup',
        regCountryCode,
        'email'
      );
      setRegOtpTarget(otpRes.target);
      setRegOtpMasked(otpRes.maskedTarget);
      setRegOtpResendSec(otpRes.resendAfterSeconds || 30);
      setRegOtpCode('');
      setOnboardStep(4);
      setAuthSuccess(`6-digit Email OTP sent to ${otpRes.maskedTarget}.`);
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    if (regForm.password.length < 6) {
      setAuthError('Password must be at least 6 characters long.');
      return;
    }
    if (regForm.password !== regForm.confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    if (!regForm.complianceAccepted) {
      setAuthError('Please accept permit & GPS verification terms.');
      return;
    }
    if (onboardStep < 4) {
      await sendSignupEmailOtp();
      return;
    }
    const cleanOtp = regOtpCode.replace(/\s+/g, '');
    if (cleanOtp.length !== 6) {
      setAuthError('Enter the 6-digit Email verification code.');
      return;
    }
    const signupEmail = (regForm.loginEmail || regForm.contactEmail || '').trim().toLowerCase();
    setLoading(true);
    try {
      const verified = await webApi.verifySmsOtp(
        regOtpTarget || signupEmail,
        'operator_signup',
        cleanOtp,
        regCountryCode
      );
      if (!verified.verified || !verified.verificationProofToken) {
        throw new Error('Email OTP verification failed.');
      }
      const res = await webApi.registerOperator({
        name: regForm.name,
        code: regForm.code,
        hqCity: regForm.hqCity,
        phone: regForm.phone,
        countryCode: regCountryCode,
        requireEmailOtp: true,
        emailVerificationToken: verified.verificationProofToken,
        contactEmail: regForm.contactEmail,
        loginEmail: regForm.loginEmail || regForm.contactEmail,
        password: regForm.password,
        licenseNumber: regForm.licenseNumber,
        taxId: regForm.taxId,
        fleetType: regForm.fleetType,
        fleetSize: Number(regForm.fleetSize) || 10,
        currency: regForm.currency,
        amenities: regForm.amenities,
      });
      setOperatorToken(res.token, true);
      onAuthenticated(res.token, res.operator);
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="op-auth-split">
      {/* LEFT SIDE - SAFARGO BRAND VISUAL SHOWCASE */}
      <aside className="op-auth-visual" aria-label="SafarGo Partner Experience">
        <img
          src={coachHeroImg}
          alt="SafarGo luxury intercity coach on a scenic highway"
          className="op-auth-bg-photo"
        />
        <div className="op-auth-overlay" />

        {/* Subtle Decorative Route Curve SVG */}
        <svg
          className="op-route-lines"
          viewBox="0 0 600 400"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M-30 330 C 120 260, 210 120, 390 155 C 500 175, 560 95, 640 35"
            stroke="rgba(45, 212, 191, 0.28)"
            strokeWidth="2"
            strokeDasharray="6 7"
          />
          <circle cx="390" cy="155" r="5" fill="#14b8a6" opacity="0.7" />
          <circle cx="156" cy="215" r="4" fill="#5eead4" opacity="0.55" />
        </svg>

        <div className="op-visual-inner">
          <div className="op-visual-top">
            <div className="op-brand-lockup">
              <div className="op-logo-emblem">
                <Bus size={22} />
              </div>
              <div>
                <div className="op-logo-text">SafarGo</div>
                <div className="op-logo-sub">PARTNER OPERATIONS</div>
              </div>
            </div>
            <span className="op-kicker-badge">
              <Sparkles size={13} /> Intercity Fleet &amp; Partner Portal
            </span>
          </div>

          <div className="op-visual-copy">
            <h1>Your Fleet. Your Business. Your Journey.</h1>
            <p>
              Manage your buses, create trips, control seat pricing and grow your
              travel business with SafarGo.
            </p>

            <div className="op-highlight-list">
              <div className="op-highlight-pill">
                <div className="op-hl-icon">
                  <Bus size={17} />
                </div>
                <div>
                  <strong>Smart Fleet Management</strong>
                  <span>Custom deck layouts, bus registry &amp; live GPS telemetry</span>
                </div>
              </div>

              <div className="op-highlight-pill">
                <div className="op-hl-icon">
                  <MapPinned size={17} />
                </div>
                <div>
                  <strong>Complete Trip Control</strong>
                  <span>Auto-KM route planning, dynamic seat fares &amp; recurrences</span>
                </div>
              </div>

              <div className="op-highlight-pill">
                <div className="op-hl-icon">
                  <TicketCheck size={17} />
                </div>
                <div>
                  <strong>Real-Time Booking Management</strong>
                  <span>Instant passenger manifests, QR boarding &amp; transparent payouts</span>
                </div>
              </div>
            </div>
          </div>

          <div className="op-visual-footer">
            <ShieldCheck size={15} />
            <span>
              Enterprise TLS Security · Role-Isolated Operator Workspaces · India (INR)
            </span>
          </div>
        </div>
      </aside>

      {/* RIGHT SIDE - PREMIUM LOGIN / RECOVERY / ONBOARDING FORM */}
      <main className="op-auth-form-pane">
        <div className="op-form-shell">
          {/* Header Row */}
          <div className="op-form-topbar">
            <div className="op-portal-chip">
              <span className="op-portal-dot" />
              <span>OPERATOR PORTAL</span>
            </div>

            {mode !== 'forgot' && (
              <div className="op-segmented" role="tablist" aria-label="Authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  className={`op-seg-btn ${mode === 'login' ? 'active' : ''}`}
                  onClick={() => switchMode('login')}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  className={`op-seg-btn ${mode === 'signup' ? 'active' : ''}`}
                  onClick={() => switchMode('signup')}
                >
                  Register Fleet
                </button>
              </div>
            )}
          </div>

          {/* Alerts */}
          {authError && (
            <div className="op-alert op-alert-error" role="alert">
              <AlertCircle size={17} />
              <span>{authError}</span>
            </div>
          )}
          {authSuccess && (
            <div className="op-alert op-alert-success" role="status">
              <CheckCircle2 size={17} />
              <span>{authSuccess}</span>
            </div>
          )}

          {/* SIGN IN VIEW */}
          {mode === 'login' && (
            <div className="op-view-animate">
              {loginOtpStep === 'otp' ? (
                <>
                  <button
                    type="button"
                    className="op-back-link"
                    onClick={() => {
                      setLoginOtpStep('credentials');
                      setAuthError('');
                      setAuthSuccess('');
                    }}
                  >
                    <ArrowLeft size={15} />
                    <span>Back to Credentials</span>
                  </button>

                  <div className="op-heading-group">
                    <h2>
                      {loginOtpChannel === 'email'
                        ? 'Verify Sign-In Email OTP'
                        : 'Verify Sign-In SMS OTP'}
                    </h2>
                    <p>
                      Enter the 6-digit {loginOtpChannel === 'email' ? 'email' : 'SMS'} verification code sent to{' '}
                      <strong>{loginOtpMasked || loginOtpTarget}</strong>.
                    </p>
                  </div>

                  <form onSubmit={handleVerifyLoginOtp} className="op-form-stack" noValidate>
                    <div className="op-field">
                      <label htmlFor="op-login-otp">
                        6-Digit {loginOtpChannel === 'email' ? 'Email' : 'SMS'} OTP Code
                      </label>
                      <div className="op-input-wrap">
                        <KeyRound size={17} className="op-input-icon" />
                        <input
                          id="op-login-otp"
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="000000"
                          value={loginOtpCode}
                          onChange={(e) =>
                            setLoginOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          style={{ letterSpacing: '0.28em', fontWeight: 800 }}
                          required
                        />
                      </div>
                    </div>

                    <div className="op-resend-bar">
                      <span>
                        Didn&apos;t receive the {loginOtpChannel === 'email' ? 'email' : 'SMS'}?
                      </span>
                      <button
                        type="button"
                        className="op-text-link"
                        disabled={loginOtpResendSec > 0 || loading}
                        onClick={handleResendLoginOtp}
                      >
                        {loginOtpResendSec > 0
                          ? `Resend in ${loginOtpResendSec}s`
                          : `Resend ${loginOtpChannel === 'email' ? 'Email' : 'SMS'} OTP`}
                      </button>
                    </div>

                    <button type="submit" className="op-submit-btn" disabled={loading}>
                      {loading ? (
                        <>
                          <span className="op-spinner" />
                          <span>Verifying OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Verify &amp; Open Dashboard</span>
                          <ArrowRight size={17} />
                        </>
                      )}
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <div className="op-heading-group">
                    <h2>Welcome Back</h2>
                    <p>Sign in with password + Email OTP or a 6-digit Email OTP code.</p>
                  </div>

                  <div className="op-segmented" style={{ marginBottom: 16, width: '100%' }}>
                    <button
                      type="button"
                      className={`op-seg-btn ${!loginViaEmailOtp ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => {
                        setLoginViaEmailOtp(false);
                        setAuthError('');
                        setAuthSuccess('');
                      }}
                    >
                      Password + Email OTP
                    </button>
                    <button
                      type="button"
                      className={`op-seg-btn ${loginViaEmailOtp ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => {
                        setLoginViaEmailOtp(true);
                        setAuthError('');
                        setAuthSuccess('');
                      }}
                    >
                      Sign In with Email OTP
                    </button>
                  </div>

                  <form onSubmit={handleLoginSubmit} className="op-form-stack" noValidate>
                    <div className="op-field">
                      <label htmlFor="op-login-email">Email Address</label>
                      <div className="op-input-wrap">
                        <Mail size={17} className="op-input-icon" />
                        <input
                          id="op-login-email"
                          type="text"
                          autoComplete="username"
                          placeholder="ops@company.in or code"
                          value={loginEmail}
                          onChange={(e) => setLoginEmail(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    {!loginViaEmailOtp && (
                      <div className="op-field">
                        <div className="op-label-row">
                          <label htmlFor="op-login-password">Password</label>
                          <button
                            type="button"
                            className="op-text-link"
                            onClick={() => switchMode('forgot')}
                          >
                            Forgot Password?
                          </button>
                        </div>
                        <div className="op-input-wrap">
                          <Lock size={17} className="op-input-icon" />
                          <input
                            id="op-login-password"
                            type={showLoginPw ? 'text' : 'password'}
                            autoComplete="current-password"
                            placeholder="Enter your operator password"
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            required
                          />
                          <button
                            type="button"
                            className="op-pw-toggle"
                            onClick={() => setShowLoginPw((v) => !v)}
                            aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                          >
                            {showLoginPw ? <EyeOff size={17} /> : <Eye size={17} />}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="op-remember-row">
                      <label className="op-checkbox-label">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                        />
                        <span>Remember me on this device</span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      className="op-submit-btn"
                      disabled={loading}
                    >
                      {loading ? (
                        <>
                          <span className="op-spinner" />
                          <span>Sending Email OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>
                            {loginViaEmailOtp
                              ? 'Send Sign-In Email OTP'
                              : 'Continue & Verify Email OTP'}
                          </span>
                          <ArrowRight size={17} />
                        </>
                      )}
                    </button>
                  </form>

                  <div className="op-support-callout">
                    <Headphones size={15} />
                    <span>
                      Need help accessing your operator account?{' '}
                      <button
                        type="button"
                        className="op-text-link"
                        onClick={() => setShowSupportModal(true)}
                      >
                        Contact SafarGo Support
                      </button>
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* FORGOT PASSWORD VIEW */}
          {mode === 'forgot' && (
            <div className="op-view-animate">
              <button
                type="button"
                className="op-back-link"
                onClick={() => switchMode('login')}
              >
                <ArrowLeft size={15} />
                <span>Back to Sign In</span>
              </button>

              <div className="op-heading-group">
                <h2>Reset Operator Password</h2>
                <p>
                  {forgotStep === 'identify' &&
                    'Enter your registered operator email address or partner code to receive a verification code.'}
                  {forgotStep === 'otp' &&
                    `Enter the 6-digit security code sent to ${forgotMaskedTarget}.`}
                  {forgotStep === 'new_password' &&
                    'Choose a strong new password with at least 8 characters, a letter, and a number.'}
                </p>
              </div>

              {forgotStep === 'identify' && (
                <form onSubmit={handleForgotSendCode} className="op-form-stack">
                  <div className="op-field">
                    <label htmlFor="op-forgot-id">Operator Email or Code</label>
                    <div className="op-input-wrap">
                      <Mail size={17} className="op-input-icon" />
                      <input
                        id="op-forgot-id"
                        type="text"
                        placeholder="ops@company.sa or NAJD"
                        value={forgotIdentifier}
                        onChange={(e) => setForgotIdentifier(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <button type="submit" className="op-submit-btn" disabled={loading}>
                    {loading ? (
                      <>
                        <span className="op-spinner" />
                        <span>Sending Verification Code...</span>
                      </>
                    ) : (
                      <span>Send Verification Code</span>
                    )}
                  </button>
                </form>
              )}

              {forgotStep === 'otp' && (
                <form onSubmit={handleForgotVerifyCode} className="op-form-stack">
                  <div className="op-field">
                    <label htmlFor="op-forgot-otp">6-Digit Verification Code</label>
                    <div className="op-input-wrap">
                      <KeyRound size={17} className="op-input-icon" />
                      <input
                        id="op-forgot-otp"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="000000"
                        value={forgotOtp}
                        onChange={(e) =>
                          setForgotOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        style={{ letterSpacing: '0.28em', fontWeight: 700 }}
                        required
                      />
                    </div>
                  </div>
                  <button type="submit" className="op-submit-btn" disabled={loading}>
                    {loading ? 'Verifying...' : 'Verify Security Code'}
                  </button>
                  <div className="op-resend-bar">
                    <span>Didn&apos;t receive the email?</span>
                    <button
                      type="button"
                      className="op-text-link"
                      disabled={forgotResendSec > 0 || loading}
                      onClick={() => handleForgotSendCode()}
                    >
                      {forgotResendSec > 0
                        ? `Resend in ${forgotResendSec}s`
                        : 'Resend Code'}
                    </button>
                  </div>
                </form>
              )}

              {forgotStep === 'new_password' && (
                <form onSubmit={handleForgotResetPassword} className="op-form-stack">
                  <div className="op-field">
                    <label htmlFor="op-new-pw">New Password</label>
                    <div className="op-input-wrap">
                      <Lock size={17} className="op-input-icon" />
                      <input
                        id="op-new-pw"
                        type={showNewPw ? 'text' : 'password'}
                        placeholder="At least 8 characters (letters + numbers)"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="op-pw-toggle"
                        onClick={() => setShowNewPw((v) => !v)}
                      >
                        {showNewPw ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                  </div>
                  <div className="op-field">
                    <label htmlFor="op-confirm-new-pw">Confirm New Password</label>
                    <div className="op-input-wrap">
                      <Lock size={17} className="op-input-icon" />
                      <input
                        id="op-confirm-new-pw"
                        type={showNewPw ? 'text' : 'password'}
                        placeholder="Re-enter your new password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <button type="submit" className="op-submit-btn" disabled={loading}>
                    {loading ? 'Updating Password...' : 'Save New Password'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* 3-STEP OPERATOR SIGNUP VIEW (Preserved Business Onboarding) */}
          {mode === 'signup' && (
            <div className="op-view-animate">
              <div className="op-heading-group" style={{ marginBottom: 14 }}>
                <h2>Register Your Fleet</h2>
                <p>Apply for an isolated SafarGo Bus Operator Console &amp; Captain App workspace.</p>
              </div>

              <form onSubmit={handleSignupSubmit} className="op-form-stack">
                <div className="stepper" style={{ marginBottom: 4 }}>
                  {[
                    { n: 1, label: '1. Company' },
                    { n: 2, label: '2. Credentials' },
                    { n: 3, label: '3. Fleet' },
                    { n: 4, label: '4. Email OTP' },
                  ].map((s) => (
                    <button
                      type="button"
                      key={s.n}
                      className={`step-pill ${onboardStep === s.n ? 'active' : ''}`}
                      onClick={() => {
                        if (s.n < 4) setOnboardStep(s.n as 1 | 2 | 3);
                      }}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                {onboardStep === 1 && (
                  <>
                    <div className="row-2">
                      <div className="op-field">
                        <label>Company Legal Name *</label>
                        <input
                          placeholder="e.g. Najd Express"
                          value={regForm.name}
                          onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                          required
                        />
                      </div>
                      <div className="op-field">
                        <label>Operator Code *</label>
                        <input
                          placeholder="e.g. NAJD"
                          value={regForm.code}
                          onChange={(e) => setRegForm({ ...regForm, code: e.target.value })}
                          required
                        />
                      </div>
                    </div>
                    <div className="row-2">
                      <div className="op-field">
                        <label>HQ City *</label>
                        <input
                          placeholder="e.g. Hyderabad, Bengaluru"
                          value={regForm.hqCity}
                          onChange={(e) => setRegForm({ ...regForm, hqCity: e.target.value })}
                          required
                        />
                      </div>
                      <div className="op-field">
                        <label>Dispatch Country *</label>
                        <select
                          value={regCountryCode}
                          onChange={(e) => setRegCountryCode(e.target.value)}
                        >
                          {COUNTRY_DIALS.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="op-field">
                      <label>Dispatch Mobile Number *</label>
                      <input
                        placeholder={
                          regCountryCode === 'IN'
                            ? '98765 43210'
                            : regCountryCode === 'SA'
                              ? '50 123 4567'
                              : 'Mobile number'
                        }
                        value={regForm.phone}
                        onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                        required
                      />
                    </div>
                    <div className="op-field">
                      <label>Official Contact Email *</label>
                      <input
                        placeholder="operations@company.in"
                        type="email"
                        value={regForm.contactEmail}
                        onChange={(e) =>
                          setRegForm({
                            ...regForm,
                            contactEmail: e.target.value,
                            loginEmail: regForm.loginEmail || e.target.value,
                          })
                        }
                        required
                      />
                    </div>
                    <div className="row-2">
                      <div className="op-field">
                        <label>TGA Transport License # *</label>
                        <input
                          placeholder="License number"
                          value={regForm.licenseNumber}
                          onChange={(e) =>
                            setRegForm({ ...regForm, licenseNumber: e.target.value })
                          }
                          required
                        />
                      </div>
                      <div className="op-field">
                        <label>VAT / CR #</label>
                        <input
                          placeholder="Commercial Reg / VAT"
                          value={regForm.taxId}
                          onChange={(e) => setRegForm({ ...regForm, taxId: e.target.value })}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className="op-submit-btn"
                      onClick={() => {
                        if (
                          !regForm.name.trim() ||
                          !regForm.code.trim() ||
                          !regForm.phone.trim() ||
                          !regForm.contactEmail.trim() ||
                          !regForm.licenseNumber.trim()
                        ) {
                          setAuthError('Please complete all required company, mobile, and license fields.');
                          return;
                        }
                        setAuthError('');
                        setOnboardStep(2);
                      }}
                    >
                      <span>Continue to Credentials</span>
                      <ArrowRight size={17} />
                    </button>
                  </>
                )}

                {onboardStep === 2 && (
                  <>
                    <div className="op-field">
                      <label>Operator Portal &amp; Captain Login Email *</label>
                      <div className="op-input-wrap">
                        <Mail size={17} className="op-input-icon" />
                        <input
                          type="email"
                          placeholder="ops@company.in"
                          value={regForm.loginEmail}
                          onChange={(e) =>
                            setRegForm({ ...regForm, loginEmail: e.target.value })
                          }
                          required
                        />
                      </div>
                    </div>
                    <div className="row-2">
                      <div className="op-field">
                        <label>Password *</label>
                        <div className="op-input-wrap">
                          <Lock size={16} className="op-input-icon" />
                          <input
                            type={showRegPw ? 'text' : 'password'}
                            placeholder="Min 6 characters"
                            value={regForm.password}
                            onChange={(e) =>
                              setRegForm({ ...regForm, password: e.target.value })
                            }
                            required
                          />
                          <button
                            type="button"
                            className="op-pw-toggle"
                            onClick={() => setShowRegPw((v) => !v)}
                          >
                            {showRegPw ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                      <div className="op-field">
                        <label>Confirm Password *</label>
                        <div className="op-input-wrap">
                          <Lock size={16} className="op-input-icon" />
                          <input
                            type={showRegConfirmPw ? 'text' : 'password'}
                            placeholder="Confirm password"
                            value={regForm.confirmPassword}
                            onChange={(e) =>
                              setRegForm({ ...regForm, confirmPassword: e.target.value })
                            }
                            required
                          />
                          <button
                            type="button"
                            className="op-pw-toggle"
                            onClick={() => setShowRegConfirmPw((v) => !v)}
                          >
                            {showRegConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                    </div>
                    <div className="row-2">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setOnboardStep(1)}
                      >
                        ← Back
                      </button>
                      <button
                        type="button"
                        className="op-submit-btn"
                        onClick={() => {
                          if (
                            !regForm.loginEmail.trim() ||
                            regForm.password.length < 6 ||
                            regForm.password !== regForm.confirmPassword
                          ) {
                            setAuthError(
                              'Enter a valid login email and matching passwords (6+ chars).'
                            );
                            return;
                          }
                          setAuthError('');
                          setOnboardStep(3);
                        }}
                      >
                        <span>Next: Fleet Details</span>
                        <ArrowRight size={17} />
                      </button>
                    </div>
                  </>
                )}

                {onboardStep === 3 && (
                  <>
                    <div className="three-col">
                      <div className="op-field">
                        <label>Primary Fleet Model</label>
                        <input
                          value={regForm.fleetType}
                          onChange={(e) =>
                            setRegForm({ ...regForm, fleetType: e.target.value })
                          }
                          required
                        />
                      </div>
                      <div className="op-field">
                        <label>Fleet Size</label>
                        <input
                          type="number"
                          value={regForm.fleetSize}
                          onChange={(e) =>
                            setRegForm({ ...regForm, fleetSize: e.target.value })
                          }
                        />
                      </div>
                      <div className="op-field">
                        <label>Currency</label>
                        <select
                          value={regForm.currency}
                          onChange={(e) =>
                            setRegForm({ ...regForm, currency: e.target.value })
                          }
                        >
                          <option value="INR">INR (Indian Rupee)</option>
                          <option value="SAR">SAR (Saudi Riyal)</option>
                          <option value="AED">AED (UAE Dirham)</option>
                          <option value="USD">USD</option>
                        </select>
                      </div>
                    </div>
                    <div className="chip-row">
                      {AMENITY_OPTIONS.map((am) => {
                        const has = regForm.amenities.includes(am);
                        return (
                          <button
                            type="button"
                            key={am}
                            className={`chip ${has ? 'active' : ''}`}
                            onClick={() =>
                              setRegForm({
                                ...regForm,
                                amenities: has
                                  ? regForm.amenities.filter((x) => x !== am)
                                  : [...regForm.amenities, am],
                              })
                            }
                          >
                            {am}
                          </button>
                        );
                      })}
                    </div>
                    <label className="op-checkbox-label">
                      <input
                        type="checkbox"
                        checked={regForm.complianceAccepted}
                        onChange={(e) =>
                          setRegForm({ ...regForm, complianceAccepted: e.target.checked })
                        }
                      />
                      <span>
                        I confirm permits, insurance &amp; live GPS compliance for platform verification.
                      </span>
                    </label>
                    <div className="row-2">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setOnboardStep(2)}
                      >
                        ← Back
                      </button>
                      <button type="submit" className="op-submit-btn" disabled={loading}>
                        {loading ? (
                          <>
                            <span className="op-spinner" />
                            <span>Sending Email OTP...</span>
                          </>
                        ) : (
                          <>
                            <span>Verify Email via Email OTP</span>
                            <ArrowRight size={17} />
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}

                {onboardStep === 4 && (
                  <>
                    <div className="op-alert op-alert-success" style={{ marginBottom: 4 }}>
                      <ShieldCheck size={17} />
                      <span>
                        We sent a 6-digit Email verification code to{' '}
                        <strong>{regOtpMasked || regOtpTarget}</strong>. Enter it below to
                        verify your operator email and create your account.
                      </span>
                    </div>

                    <div className="op-field">
                      <label htmlFor="op-signup-otp">6-Digit Email OTP Code *</label>
                      <div className="op-input-wrap">
                        <KeyRound size={17} className="op-input-icon" />
                        <input
                          id="op-signup-otp"
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="000000"
                          value={regOtpCode}
                          onChange={(e) =>
                            setRegOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          style={{ letterSpacing: '0.28em', fontWeight: 800 }}
                          required
                        />
                      </div>
                    </div>

                    <div className="op-resend-bar">
                      <button
                        type="button"
                        className="op-text-link"
                        disabled={regOtpResendSec > 0 || loading}
                        onClick={() => sendSignupEmailOtp()}
                      >
                        {regOtpResendSec > 0
                          ? `Resend Email OTP in ${regOtpResendSec}s`
                          : 'Resend Email OTP'}
                      </button>
                      <button
                        type="button"
                        className="op-text-link"
                        onClick={() => setOnboardStep(1)}
                      >
                        Change Email Address
                      </button>
                    </div>

                    <div className="row-2">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setOnboardStep(3)}
                      >
                        ← Back
                      </button>
                      <button type="submit" className="op-submit-btn" disabled={loading}>
                        {loading ? 'Verifying & Creating...' : 'Verify OTP & Create Account'}
                      </button>
                    </div>
                  </>
                )}
              </form>
            </div>
          )}

          {/* Minimal Portal Footer */}
          <footer className="op-auth-footer">
            <span>© 2026 SafarGo Technologies · Bus Operator Portal</span>
            <span>Need onboarding help? ops-support@safargo.in</span>
          </footer>
        </div>
      </main>

      {/* Support Help Popover Modal */}
      {showSupportModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="SafarGo Operator Support Desk"
          onClick={() => setShowSupportModal(false)}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 440 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>SafarGo Operator Support Desk</h3>
            <p className="muted">
              Our partner onboarding team assists fleet operators across India
              with KYC approval, transport permit verification, and live GPS captain onboarding.
            </p>
            <div className="detail-list">
              <div>
                <strong>Partner Helpdesk Email:</strong> ops-support@safargo.in
              </div>
              <div>
                <strong>Hyderabad Dispatch Line:</strong> +91 40 4800 0190 (24/7)
              </div>
              <div>
                <strong>KYC Review SLA:</strong> Under 4 business hours
              </div>
            </div>
            <div className="modal-actions" style={{ marginTop: 16 }}>
              <button
                type="button"
                className="btn-primary"
                onClick={() => setShowSupportModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
