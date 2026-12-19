import * as BaseUI from '@lobehub/ui';
import { useForm } from '@lobehub/ui/form';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OtpCodeInput } from '@/features/Auth/OtpCodeInput';
import { SignInEmailStep } from '@/features/Auth/SignIn/SignInEmailStep';
import { SignInPhoneStep } from '@/features/Auth/SignIn/SignInPhoneStep';
import BetterAuthSignUpForm from '@/features/Auth/SignUp/BetterAuthSignUpForm';
import { VerifyPhoneContent } from '@/features/Auth/VerifyPhone/VerifyPhoneContent';

import AuthAgreement, { useAuthAgreement } from './AuthAgreement';
import AuthFooterLinks from './AuthFooterLinks';
import { AuthServerConfigProvider } from './AuthServerConfigProvider';

interface TransMockProps {
  components?: Record<string, ReactElement>;
  i18nKey: string;
}

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  Trans: ({ components, i18nKey }: TransMockProps) => (
    <>
      {i18nKey}
      {components?.terms}
      {components?.privacy}
    </>
  ),
}));

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const expectLinksToOpenInNewTabs = () => {
  const links = screen.getAllByRole('link');

  expect(links).toHaveLength(2);
  expect(links[0]?.getAttribute('href')).toBe('/terms');
  expect(links[1]?.getAttribute('href')).toBe('/privacy');
  for (const link of links) {
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  }
};

describe('AuthAgreement', () => {
  it('should keep the passive agreement visible and open its links in new tabs', () => {
    render(<AuthAgreement />);

    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('footer.agreement')).toBeTruthy();
    expectLinksToOpenInNewTabs();
  });

  it('should use the active agreement copy with the checkbox', () => {
    render(<AuthAgreement checked={false} onChange={vi.fn()} />);

    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.getByText('agreement.checkbox')).toBeTruthy();
    expectLinksToOpenInNewTabs();
  });
});

describe('SignInEmailStep', () => {
  it('should confirm the agreement before social sign-in', async () => {
    let confirmAgreement: (() => Promise<void>) | (() => void) | undefined;
    vi.spyOn(BaseUI, 'confirmModal').mockImplementation(({ onOk }) => {
      confirmAgreement = onOk;
      return { close: vi.fn(), destroy: vi.fn() };
    });
    const onSocialSignIn = vi.fn();

    const TestSignInEmailStep = () => {
      const form = useForm<{ email: string }>({ initialValues: { email: '' } });

      return (
        <SignInEmailStep
          disableEmailPassword
          serverConfigInit
          form={form}
          isSocialOnly={false}
          loading={false}
          oAuthSSOProviders={['google']}
          socialLoading={null}
          onGoToPhone={vi.fn()}
          onGoToSignup={vi.fn()}
          onResetEmail={vi.fn()}
          onSetPassword={vi.fn()}
          onSocialSignIn={onSocialSignIn}
        />
      );
    };

    render(<TestSignInEmailStep />);
    fireEvent.click(screen.getByRole('button', { name: /Google/ }));

    expect(BaseUI.confirmModal).toHaveBeenCalledOnce();
    expect(onSocialSignIn).not.toHaveBeenCalled();

    await act(async () => {
      await confirmAgreement?.();
    });

    expect(onSocialSignIn).toHaveBeenCalledWith('google');
  });
});

vi.mock('@/features/Auth/SignUp/useSignUp', () => ({
  useSignUp: () => ({
    form: useForm({ initialValues: { email: '', firstName: '', lastName: '' } }),
    loading: false,
    socialLoading: null,
  }),
}));

vi.mock('@/features/Auth/VerifyPhone/useVerifyPhone', () => ({
  useVerifyPhone: () => ({ step: 'phone' }),
}));

const EmailStep = () => (
  <SignInEmailStep
    serverConfigInit
    form={useForm({ initialValues: { email: '' } })}
    isSocialOnly={false}
    loading={false}
    oAuthSSOProviders={['oidc', 'okta']}
    socialLoading={null}
    onGoToPhone={vi.fn()}
    onGoToSignup={vi.fn()}
    onResetEmail={vi.fn()}
    onSetPassword={vi.fn()}
    onSocialSignIn={vi.fn()}
  />
);

const PhoneStep = () => (
  <SignInPhoneStep
    loading={false}
    otpForm={useForm({ initialValues: { code: '' } })}
    phoneForm={useForm({ initialValues: { phoneNumber: '' } })}
    resending={false}
    step="phone"
    onBackToEmail={vi.fn()}
    onResend={vi.fn()}
  />
);

describe('account identifiers on RTL pages', () => {
  it('distinguishes providers and phone sign-in without needing hover tooltips', () => {
    render(<EmailStep />);
    for (const name of [/OIDC/, /Okta/, /Phone/i]) {
      expect(screen.getByRole('button', { name })).toHaveTextContent(name);
    }
  });

  it.each([
    ['sign-in', EmailStep],
    ['registration', BetterAuthSignUpForm],
    ['phone sign-in', PhoneStep],
    ['phone verification', () => <VerifyPhoneContent callbackUrl="/" />],
  ] as const)('keeps the entered value left-to-right during %s', (_, Step) => {
    const { container } = render(
      <MemoryRouter>
        <AuthServerConfigProvider>
          <div dir="rtl">
            <Step />
          </div>
        </AuthServerConfigProvider>
      </MemoryRouter>,
    );
    const input = container.querySelector<HTMLInputElement>('input[inputmode]')!;
    const value = input.inputMode === 'tel' ? '+989120000000' : 'test+1@example.com';
    fireEvent.change(input, { target: { value } });
    expect(screen.getByDisplayValue(value)).toHaveAttribute('dir', 'ltr');
  });
});

describe('OtpCodeInput', () => {
  it.each(['۱۲۳۴۵۶', '١٢٣٤٥٦', '12 ۳-٤5۶', '123456'])(
    'fills the six numeric cells in order when pasting %s',
    async (code) => {
      const onChange = vi.fn();
      render(<OtpCodeInput onChange={onChange} />);
      const cells = screen.getAllByRole<HTMLInputElement>('textbox');

      expect(cells).toHaveLength(6);
      expect(cells[0]).toHaveAttribute('inputmode', 'numeric');
      fireEvent.paste(cells[0], { clipboardData: { getData: () => code } });
      await waitFor(() => expect(cells.map((cell) => cell.value).join('')).toBe('123456'));
      expect(onChange.mock.calls.at(-1)?.[0]).toBe('123456');
    },
  );

  it('only reports blur to the form when focus leaves the entire code', () => {
    const onBlur = vi.fn();
    render(<OtpCodeInput onBlur={onBlur} />);
    const [first, second] = screen.getAllByRole('textbox');

    fireEvent.blur(first, { relatedTarget: second });
    expect(onBlur).not.toHaveBeenCalled();
    fireEvent.blur(second, { relatedTarget: document.body });
    expect(onBlur).toHaveBeenCalledOnce();
  });
});

describe('AuthFooterLinks', () => {
  it('should open its links in new tabs', () => {
    render(<AuthFooterLinks />);

    expectLinksToOpenInNewTabs();
  });
});

describe('useAuthAgreement', () => {
  it('should keep the agreement unchecked when confirmation is cancelled', () => {
    const requestConfirmation = vi.fn();
    const continueAction = vi.fn();
    const { result } = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(result.current.agreementChecked).toBe(false);
    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(continueAction).not.toHaveBeenCalled();
  });

  it('should check the agreement and reuse consent after confirmation', () => {
    const requestConfirmation = vi.fn((onConfirm: () => void) => onConfirm());
    const continueAction = vi.fn();
    const { result } = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(result.current.agreementChecked).toBe(true);

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(continueAction).toHaveBeenCalledTimes(2);
  });

  it('should skip confirmation when the agreement is checked manually', () => {
    const requestConfirmation = vi.fn();
    const continueAction = vi.fn();
    const { result } = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      result.current.setAgreementChecked(true);
    });

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(continueAction).toHaveBeenCalledOnce();
  });

  it('should skip confirmation on later visits after consent was given once', () => {
    const requestConfirmation = vi.fn((onConfirm: () => void) => onConfirm());
    const continueAction = vi.fn();
    const firstVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      firstVisit.result.current.continueWithAgreement(continueAction);
    });
    firstVisit.unmount();

    // A fresh hook instance simulates the user returning to the sign-in page.
    const secondVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    expect(secondVisit.result.current.agreementChecked).toBe(true);

    act(() => {
      secondVisit.result.current.continueWithAgreement(continueAction);
    });

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(continueAction).toHaveBeenCalledTimes(2);
  });

  it('QA A08: acceptance from a previous browser session (localStorage) does not pre-check', () => {
    localStorage.setItem('lobehub:auth:agreement-accepted:v1', 'true');
    sessionStorage.clear();

    const visit = renderHook(() => useAuthAgreement(vi.fn()));

    expect(visit.result.current.agreementChecked).toBe(false);
  });

  it('should forget persisted consent once the agreement is unchecked', () => {
    const requestConfirmation = vi.fn();
    const firstVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      firstVisit.result.current.setAgreementChecked(true);
    });
    act(() => {
      firstVisit.result.current.setAgreementChecked(false);
    });
    firstVisit.unmount();

    const secondVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    expect(secondVisit.result.current.agreementChecked).toBe(false);
  });
});
