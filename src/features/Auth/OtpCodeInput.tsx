import { InputOTP } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import type { FocusEventHandler } from 'react';

const styles = stylex.create({
  input: {
    flexBasis: 0,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    width: '100%',
  },
  otp: {
    direction: 'ltr',
    display: 'flex',
    justifyContent: 'space-between',
    width: '100%',
  },
});

interface OtpCodeInputProps {
  autoFocus?: boolean;
  disabled?: boolean;
  id?: string;
  onBlur?: FocusEventHandler;
  /** Injected by Form.Item — required for OTP to bind into the form. */
  onChange?: (value: string) => void;
  size?: 'large' | 'middle' | 'small';
  status?: 'error' | 'warning';
  /** Injected by Form.Item — required for OTP to bind into the form. */
  value?: string;
}

/**
 * Form.Item-compatible OTP input. Must forward value/onChange so the form can
 * read the entered code (otherwise submit always fails "required").
 */
export const OtpCodeInput = ({
  autoFocus,
  disabled,
  id,
  onBlur,
  onChange,
  size = 'large',
  value,
}: OtpCodeInputProps) => (
  <InputOTP
    autoFocus={autoFocus}
    className={stylex.props(styles.otp).className}
    classNames={{ input: stylex.props(styles.input).className }}
    disabled={disabled}
    id={id}
    length={6}
    size={size}
    value={value}
    onBlur={onBlur}
    onChange={onChange}
  />
);
