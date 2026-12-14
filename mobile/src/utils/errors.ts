import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export type ErrorContextType =
  | 'general'
  | 'booking'
  | 'payment'
  | 'pdf'
  | 'gps'
  | 'auth';

const TECHNICAL_PATTERN =
  /econnrefused|enotfound|etimedout|failed to fetch|network request failed|abort|timeout|unexpected token|json parse|syntaxerror|typeerror|referenceerror|sqlite|postgres|relation "|column "|sql|internal server error|http \d{3}/i;

export function toFriendlyErrorMessage(
  err: unknown,
  context: ErrorContextType = 'general',
  status?: number,
  code?: string
): string {
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? err.message
        : '';
  const msg = raw.trim();

  if (code === 'ACCOUNT_SUSPENDED' || (status === 403 && /suspend/i.test(msg))) {
    return 'Your account has been suspended. Please contact support for assistance.';
  }

  if (status === 401 && /session|token|unauth|expired/i.test(msg)) {
    return 'Your session has expired. Please sign in again.';
  }

  if (/abort|timed out|timeout/i.test(msg)) {
    return "We're having trouble connecting right now. Please try again shortly.";
  }

  if (/network request failed|failed to fetch|econnrefused|enotfound|offline/i.test(msg)) {
    return 'Unable to connect. Please check your internet connection and try again.';
  }

  if ((status && status >= 500) || (TECHNICAL_PATTERN.test(msg) && (!status || status >= 500))) {
    if (context === 'booking') {
      return "We couldn't complete your booking. No payment should be considered successful unless it has been confirmed. Please check your booking status before trying again.";
    }
    if (context === 'payment') {
      return 'Your payment could not be completed. If money was deducted, please check your booking status or contact support.';
    }
    if (context === 'pdf') {
      return "We couldn't download your ticket right now. Please try again.";
    }
    if (context === 'gps') {
      return 'Live bus location is temporarily unavailable.';
    }
    return "We're having trouble connecting right now. Please try again shortly.";
  }

  if (!msg || TECHNICAL_PATTERN.test(msg)) {
    switch (context) {
      case 'booking':
        return "We couldn't complete your booking. No payment should be considered successful unless it has been confirmed. Please check your booking status before trying again.";
      case 'payment':
        return 'Your payment could not be completed. If money was deducted, please check your booking status or contact support.';
      case 'pdf':
        return "We couldn't download your ticket right now. Please try again.";
      case 'gps':
        return 'Live bus location is temporarily unavailable.';
      case 'auth':
        return 'We could not sign you in right now. Please check your details and try again.';
      default:
        return 'Something went wrong. Please try again.';
    }
  }

  // Strip raw trailing HTTP status codes or technical host URLs if present
  return msg
    .replace(/\s*\(HTTP\s*\d+\)/gi, '')
    .replace(/https?:\/\/[^\s)]+/gi, 'SafarGo service')
    .trim();
}
