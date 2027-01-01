// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import { UserRole } from '../../types/auth';

const {
  mockUseAuth0,
  mockIsAuth0Configured,
  mockGetCsrfTokenFromCookie,
  mockSetAuthTokenProvider,
  mockAuthServiceGetSession,
  mockAuthServiceInitLocalSession,
  mockAuthServiceClearSession,
} = vi.hoisted(() => ({
  mockUseAuth0: vi.fn(),
  mockIsAuth0Configured: vi.fn(),
  mockGetCsrfTokenFromCookie: vi.fn(),
  mockSetAuthTokenProvider: vi.fn(),
  mockAuthServiceGetSession: vi.fn(),
  mockAuthServiceInitLocalSession: vi.fn(),
  mockAuthServiceClearSession: vi.fn(),
}));

vi.mock('@auth0/auth0-react', () => ({
  useAuth0: mockUseAuth0,
}));

vi.mock('../../config/auth0Config', () => ({
  isAuth0Configured: mockIsAuth0Configured,
}));

vi.mock('../../utils/apiClient', () => ({
  getCsrfTokenFromCookie: mockGetCsrfTokenFromCookie,
  setAuthTokenProvider: mockSetAuthTokenProvider,
}));

vi.mock('../../services/authService', () => ({
  AuthService: {
    getSession: mockAuthServiceGetSession,
    initLocalSession: mockAuthServiceInitLocalSession,
    clearSession: mockAuthServiceClearSession,
  },
}));

import { AuthLogin } from '../../components/AuthLogin';
import { AUTH_ERROR_MESSAGES, useAuthManager } from '../../hooks/useAuthManager';

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AuthLogin Component', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockIsAuth0Configured.mockReturnValue(false);
    mockGetCsrfTokenFromCookie.mockReturnValue(null);
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('Standard login view', () => {
    it('renders Auth0 login button when Auth0 is configured and calls onAuth0Login', () => {
      mockIsAuth0Configured.mockReturnValue(true);
      const onLogin = vi.fn();
      const onAuth0Login = vi.fn();

      render(<AuthLogin onLogin={onLogin} onAuth0Login={onAuth0Login} />);

      const auth0Btn = screen.getByRole('button', { name: /Sign In with Auth0/i });
      expect(auth0Btn).toBeInTheDocument();
      expect(screen.getByText('Local Authentication (Dev Only)')).toBeInTheDocument();

      fireEvent.click(auth0Btn);
      expect(onAuth0Login).toHaveBeenCalledTimes(1);
    });

    it('hides Auth0 button when Auth0 is not configured and calls onLogin with selected role', () => {
      mockIsAuth0Configured.mockReturnValue(false);
      const onLogin = vi.fn();

      render(<AuthLogin onLogin={onLogin} />);

      expect(screen.queryByRole('button', { name: /Sign In with Auth0/i })).not.toBeInTheDocument();
      expect(screen.getByText('Local Authentication')).toBeInTheDocument();

      // Default role is ANALYST
      fireEvent.click(screen.getByRole('button', { name: /Enter Dashboard/i }));
      expect(onLogin).toHaveBeenCalledWith(UserRole.ANALYST);

      // Select Administrator role and submit
      fireEvent.click(screen.getByRole('button', { name: /Administrator/i }));
      fireEvent.click(screen.getByRole('button', { name: /Enter Dashboard/i }));
      expect(onLogin).toHaveBeenLastCalledWith(UserRole.ADMIN);
    });

    it('renders authError banner and invokes onDismissError when dismissed', () => {
      const onLogin = vi.fn();
      const onDismissError = vi.fn();

      render(
        <AuthLogin
          onLogin={onLogin}
          authError="Access was denied by the identity provider."
          onDismissError={onDismissError}
        />
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Authentication Failed');
      expect(alert).toHaveTextContent('Access was denied by the identity provider.');

      fireEvent.click(screen.getByRole('button', { name: /Dismiss authentication error/i }));
      expect(onDismissError).toHaveBeenCalledTimes(1);
    });
  });

  describe('Onboarding view (onboardingRequired=true)', () => {
    it('shows validation error when organization name is empty on create_organization tab', async () => {
      render(<AuthLogin onLogin={vi.fn()} onboardingRequired={true} />);

      expect(screen.getByText('Organization Onboarding')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Create Organization & Continue/i }));

      expect(screen.getByRole('alert')).toHaveTextContent('Please enter an organization name.');
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('submits create_organization, shows loading state, and calls onOnboardingComplete with hydrated org context', async () => {
      mockGetCsrfTokenFromCookie.mockReturnValue('csrf-tok-123');
      const getAccessToken = vi.fn().mockResolvedValue('spa-token-abc');
      const onOnboardingComplete = vi.fn().mockResolvedValue(undefined);

      let resolveFetch!: (res: Response) => void;
      vi.mocked(globalThis.fetch).mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          })
      );

      render(
        <AuthLogin
          onLogin={vi.fn()}
          onboardingRequired={true}
          getAccessToken={getAccessToken}
          onOnboardingComplete={onOnboardingComplete}
        />
      );

      const input = screen.getByLabelText('Organization Name');
      fireEvent.change(input, { target: { value: '  Acme Red Team  ' } });
      fireEvent.click(screen.getByRole('button', { name: /Create Organization & Continue/i }));

      // Loading state while request is in-flight
      await waitFor(() => {
        expect(screen.getByText('Completing Setup...')).toBeInTheDocument();
      });
      expect(input).toBeDisabled();

      resolveFetch(
        createJsonResponse(
          {
            organization: { id: 'org_acme_1', name: 'Acme Red Team' },
            user: {
              id: 'usr_1',
              email: 'lead@acme.test',
              name: 'Lead',
              role: UserRole.ADMIN,
              organizationId: 'org_acme_1',
            },
          },
          201
        )
      );

      await waitFor(() => {
        expect(onOnboardingComplete).toHaveBeenCalledWith({
          user: {
            id: 'usr_1',
            email: 'lead@acme.test',
            name: 'Lead',
            role: UserRole.ADMIN,
            organizationId: 'org_acme_1',
          },
          organizationId: 'org_acme_1',
          organization: { id: 'org_acme_1', name: 'Acme Red Team' },
        });
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/onboarding',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            Authorization: 'Bearer spa-token-abc',
            'X-CSRF-Token': 'csrf-tok-123',
          }),
          body: JSON.stringify({
            action: 'create_organization',
            organizationName: 'Acme Red Team',
          }),
        })
      );
    });

    it('displays actionable data.message instead of generic data.error on 409 ALREADY_PROVISIONED', async () => {
      const onOnboardingComplete = vi.fn();
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse(
          {
            error: 'Conflict',
            code: 'ALREADY_PROVISIONED',
            message: 'Account is already provisioned or cannot be onboarded',
          },
          409
        )
      );

      render(
        <AuthLogin
          onLogin={vi.fn()}
          onboardingRequired={true}
          onOnboardingComplete={onOnboardingComplete}
        />
      );

      fireEvent.change(screen.getByLabelText('Organization Name'), {
        target: { value: 'Taken Org' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Create Organization & Continue/i }));

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent('Account is already provisioned or cannot be onboarded');
        expect(alert).not.toHaveTextContent(/^Conflict$/);
      });
      expect(onOnboardingComplete).not.toHaveBeenCalled();
    });

    it('displays actionable identity-link guidance on 409 IDENTITY_LINK_REQUIRED', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse(
          {
            error: 'Conflict',
            code: 'IDENTITY_LINK_REQUIRED',
            message:
              'An account with this email already exists under a different sign-in method. Please sign in with your original sign-in method or contact an administrator to link your accounts.',
          },
          409
        )
      );

      render(<AuthLogin onLogin={vi.fn()} onboardingRequired={true} />);

      fireEvent.change(screen.getByLabelText('Organization Name'), {
        target: { value: 'Any Org Name' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Create Organization & Continue/i }));

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent(/different sign-in method/i);
        expect(alert).not.toHaveTextContent(/^Conflict$/);
      });
    });

    it('renders sign-out button in authError banner when not in onboarding view', () => {
      const onLogout = vi.fn().mockResolvedValue(undefined);
      render(
        <AuthLogin
          onLogin={vi.fn()}
          authError={AUTH_ERROR_MESSAGES.IDENTITY_LINK_REQUIRED}
          onLogout={onLogout}
        />
      );

      expect(screen.queryByText('Organization Onboarding')).not.toBeInTheDocument();
      const signOutBtn = screen.getByRole('button', {
        name: /Sign out and try a different sign-in method/i,
      });
      fireEvent.click(signOutBtn);
      expect(onLogout).toHaveBeenCalledTimes(1);
    });

    it('displays network error banner when POST /api/onboarding rejects', async () => {
      vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('Network down'));

      render(<AuthLogin onLogin={vi.fn()} onboardingRequired={true} />);

      fireEvent.change(screen.getByLabelText('Organization Name'), {
        target: { value: 'Acme Org' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Create Organization & Continue/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Network error while contacting /api/onboarding. Please try again.'
        );
      });
    });

    it('switches to accept_invitation tab, validates empty token, and submits invitation token', async () => {
      const onOnboardingComplete = vi.fn().mockResolvedValue(undefined);
      const onLogout = vi.fn().mockResolvedValue(undefined);

      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse(
          {
            organizationId: 'org_invited_9',
            user: {
              id: 'usr_2',
              email: 'invited@acme.test',
              role: UserRole.ANALYST,
              organizationId: 'org_invited_9',
            },
          },
          200
        )
      );

      render(
        <AuthLogin
          onLogin={vi.fn()}
          onboardingRequired={true}
          onOnboardingComplete={onOnboardingComplete}
          onLogout={onLogout}
        />
      );

      // Switch to Join with Token tab
      fireEvent.click(screen.getByRole('button', { name: /Join with Token/i }));
      expect(screen.getByLabelText('Invitation Token')).toBeInTheDocument();

      // Empty token validation
      fireEvent.click(screen.getByRole('button', { name: /Accept Invitation & Continue/i }));
      expect(screen.getByRole('alert')).toHaveTextContent('Please enter your invitation token.');
      expect(globalThis.fetch).not.toHaveBeenCalled();

      // Valid token submission
      fireEvent.change(screen.getByLabelText('Invitation Token'), {
        target: { value: '  inv_token_xyz  ' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Accept Invitation & Continue/i }));

      await waitFor(() => {
        expect(onOnboardingComplete).toHaveBeenCalledWith({
          user: {
            id: 'usr_2',
            email: 'invited@acme.test',
            role: UserRole.ANALYST,
            organizationId: 'org_invited_9',
          },
          organizationId: 'org_invited_9',
          organization: undefined,
        });
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/onboarding',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            action: 'accept_invitation',
            token: 'inv_token_xyz',
          }),
        })
      );

      // Logout button in onboarding view
      fireEvent.click(screen.getByRole('button', { name: /Sign out and use a different account/i }));
      expect(onLogout).toHaveBeenCalledTimes(1);
    });
  });
});

describe('useAuthManager Hook', () => {
  const originalFetch = globalThis.fetch;
  const originalLocation = window.location;

  let mockLoginWithRedirect: ReturnType<typeof vi.fn>;
  let mockAuth0Logout: ReturnType<typeof vi.fn>;
  let mockGetAccessTokenSilently: ReturnType<typeof vi.fn>;
  let mockLocationReplace: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockLoginWithRedirect = vi.fn();
    mockAuth0Logout = vi.fn();
    mockGetAccessTokenSilently = vi.fn().mockResolvedValue('auth0-access-token');
    mockLocationReplace = vi.fn();

    mockIsAuth0Configured.mockReturnValue(false);
    mockAuthServiceGetSession.mockReturnValue(null);
    mockAuthServiceInitLocalSession.mockReturnValue({
      token: 'local-tok',
      refresh_token: 'local-ref',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      user: {
        id: 'local_analyst',
        email: 'dev-analyst@local.ares.app',
        name: 'Local Analyst',
        role: UserRole.ANALYST,
        organization_id: 'local_dev_org',
        created_at: '2026-01-01T00:00:00.000Z',
      },
    });
    mockGetCsrfTokenFromCookie.mockReturnValue(null);

    mockUseAuth0.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
      user: null,
      loginWithRedirect: mockLoginWithRedirect,
      logout: mockAuth0Logout,
      getAccessTokenSilently: mockGetAccessTokenSilently,
    });

    globalThis.fetch = vi.fn();
    window.history.replaceState({}, '', '/');

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        origin: 'http://localhost:3000',
        pathname: '/',
        search: '',
        hash: '',
        replace: mockLocationReplace,
      },
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it('mounts in local/cookie mode with existing session and handles URL params & clearAuthError', () => {
    mockAuthServiceGetSession.mockReturnValue({
      user: {
        id: 'usr_local_1',
        email: 'local@ares.app',
        name: 'Local User',
        role: UserRole.ADMIN,
        organization_id: 'org_local',
        created_at: '2026-01-01T00:00:00.000Z',
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        origin: 'http://localhost:3000',
        pathname: '/dashboard',
        search: '?error=access_denied&onboarding=required',
        hash: '',
        replace: mockLocationReplace,
      },
    });
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});

    const { result } = renderHook(() => useAuthManager());

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.user?.id).toBe('usr_local_1');
    expect(result.current.authError).toBe(AUTH_ERROR_MESSAGES.access_denied);
    expect(result.current.onboardingRequired).toBe(true);
    expect(replaceStateSpy).toHaveBeenCalled();

    act(() => {
      result.current.clearAuthError();
    });
    expect(result.current.authError).toBeNull();

    // Global onboarding-required event
    act(() => {
      result.current.setOnboardingRequired(false);
    });
    expect(result.current.onboardingRequired).toBe(false);

    act(() => {
      window.dispatchEvent(new Event('ares:onboarding-required'));
    });
    expect(result.current.onboardingRequired).toBe(true);
  });

  describe('Auth0 mode GET /api/onboarding resolution', () => {
    beforeEach(() => {
      mockIsAuth0Configured.mockReturnValue(true);
      mockUseAuth0.mockReturnValue({
        isAuthenticated: true,
        isLoading: false,
        user: {
          sub: 'auth0|user-1',
          email: 'user1@example.com',
          name: 'User One',
        },
        loginWithRedirect: mockLoginWithRedirect,
        logout: mockAuth0Logout,
        getAccessTokenSilently: mockGetAccessTokenSilently,
      });
    });

    it('provisions user when GET /api/onboarding returns provisioned', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({
          status: 'provisioned',
          user: {
            id: 'usr_db_1',
            email: 'user1@example.com',
            name: 'User One',
            role: UserRole.RED_TEAM_LEAD,
            organizationId: 'org_999',
          },
        })
      );

      const { result } = renderHook(() => useAuthManager());

      await waitFor(() => {
        expect(result.current.user?.id).toBe('usr_db_1');
      });

      expect(result.current.isAuthenticated).toBe(true);
      expect(result.current.user?.organization_id).toBe('org_999');
      expect(result.current.user?.role).toBe(UserRole.RED_TEAM_LEAD);
      expect(result.current.onboardingRequired).toBe(false);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/onboarding',
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: 'Bearer auth0-access-token' },
        })
      );
    });

    it('sets onboardingRequired=true when GET /api/onboarding returns onboarding_required', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({ status: 'onboarding_required' }, 200)
      );

      const { result } = renderHook(() => useAuthManager());

      await waitFor(() => {
        expect(result.current.onboardingRequired).toBe(true);
      });
      expect(result.current.authError).toBeNull();
    });

    it('sets IDENTITY_LINK_REQUIRED authError and keeps onboardingRequired=false when GET /api/onboarding returns 409 IDENTITY_LINK_REQUIRED', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({ error: 'Conflict', code: 'IDENTITY_LINK_REQUIRED' }, 409)
      );

      const { result } = renderHook(() => useAuthManager());

      await waitFor(() => {
        expect(result.current.authError).toBe(AUTH_ERROR_MESSAGES.IDENTITY_LINK_REQUIRED);
      });
      expect(result.current.onboardingRequired).toBe(false);
    });

    it('sets USER_DEACTIVATED authError when GET /api/onboarding returns 403 USER_DEACTIVATED', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({ code: 'USER_DEACTIVATED' }, 403)
      );

      const { result } = renderHook(() => useAuthManager());

      await waitFor(() => {
        expect(result.current.authError).toBe(AUTH_ERROR_MESSAGES.USER_DEACTIVATED);
      });
      expect(result.current.onboardingRequired).toBe(false);
    });

    it('sets legacy_org_migration_required authError when GET /api/onboarding returns 403 LEGACY_ORG_MIGRATION_REQUIRED', async () => {
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({ code: 'LEGACY_ORG_MIGRATION_REQUIRED' }, 403)
      );

      const { result } = renderHook(() => useAuthManager());

      await waitFor(() => {
        expect(result.current.authError).toBe(AUTH_ERROR_MESSAGES.legacy_org_migration_required);
      });
      expect(result.current.onboardingRequired).toBe(false);
    });
  });

  describe('completeOnboarding', () => {
    it('hydrates localUser and clears onboardingRequired when payload.user is provided', async () => {
      const { result } = renderHook(() => useAuthManager());

      act(() => {
        result.current.setOnboardingRequired(true);
      });

      await act(async () => {
        await result.current.completeOnboarding({
          organizationId: 'org_hydrated',
          user: {
            id: 'usr_new',
            email: 'new@ares.app',
            name: 'New Admin',
            role: UserRole.ADMIN,
          },
        });
      });

      expect(result.current.onboardingRequired).toBe(false);
      expect(result.current.isAuthenticated).toBe(true);
      expect(result.current.user?.organization_id).toBe('org_hydrated');
      expect(mockLocationReplace).not.toHaveBeenCalled();
    });

    it('reloads via window.location.replace in cookie-reload path when payload.user is absent', async () => {
      const { result } = renderHook(() => useAuthManager());

      await act(async () => {
        await result.current.completeOnboarding();
      });

      expect(result.current.onboardingRequired).toBe(false);
      expect(mockLocationReplace).toHaveBeenCalledWith('/');
    });

    it('refreshes Auth0 access token before clearing onboardingRequired in Auth0 mode', async () => {
      mockIsAuth0Configured.mockReturnValue(true);
      mockUseAuth0.mockReturnValue({
        isAuthenticated: true,
        isLoading: false,
        user: {
          sub: 'auth0|with-org',
          email: 'org@example.com',
          'https://ares.app/org_id': 'org_existing',
        },
        loginWithRedirect: mockLoginWithRedirect,
        logout: mockAuth0Logout,
        getAccessTokenSilently: mockGetAccessTokenSilently,
      });

      const { result } = renderHook(() => useAuthManager());

      act(() => {
        result.current.setOnboardingRequired(true);
      });

      await act(async () => {
        await result.current.completeOnboarding();
      });

      expect(mockGetAccessTokenSilently).toHaveBeenCalledWith({ cacheMode: 'off' });
      expect(result.current.onboardingRequired).toBe(false);
      expect(mockLocationReplace).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('calls server logout with CSRF token and triggers Auth0 logout in Auth0 mode', async () => {
      mockIsAuth0Configured.mockReturnValue(true);
      mockGetCsrfTokenFromCookie.mockReturnValue('csrf-logout-token');
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(createJsonResponse({ success: true }, 200));

      mockUseAuth0.mockReturnValue({
        isAuthenticated: true,
        isLoading: false,
        user: {
          sub: 'auth0|user-2',
          email: 'u2@example.com',
          'https://ares.app/org_id': 'org_2',
        },
        loginWithRedirect: mockLoginWithRedirect,
        logout: mockAuth0Logout,
        getAccessTokenSilently: mockGetAccessTokenSilently,
      });

      const { result } = renderHook(() => useAuthManager());

      await act(async () => {
        await result.current.logout();
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/auth/login?provider=logout',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: { 'X-CSRF-Token': 'csrf-logout-token' },
        })
      );
      expect(mockAuth0Logout).toHaveBeenCalledWith({
        logoutParams: { returnTo: 'http://localhost:3000' },
      });
    });

    it('calls server logout with CSRF token and clears local session in local mode', async () => {
      mockGetCsrfTokenFromCookie.mockReturnValue('csrf-local-logout');
      mockAuthServiceGetSession.mockReturnValue({
        user: {
          id: 'usr_local',
          email: 'local@ares.app',
          name: 'Local',
          role: UserRole.ANALYST,
          organization_id: 'org_local',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      });
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(createJsonResponse({ success: true }, 200));

      const { result } = renderHook(() => useAuthManager());
      expect(result.current.isAuthenticated).toBe(true);

      await act(async () => {
        await result.current.logout();
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/auth/login?provider=logout',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: { 'X-CSRF-Token': 'csrf-local-logout' },
        })
      );
      expect(mockAuthServiceClearSession).toHaveBeenCalledTimes(1);
      expect(result.current.isAuthenticated).toBe(false);
      expect(result.current.user).toBeNull();
    });
  });

  describe('loginWithAuth0, loginLocal, and getAccessToken', () => {
    it('loginWithAuth0 calls loginWithRedirect only when Auth0 is configured', () => {
      mockIsAuth0Configured.mockReturnValue(false);
      const { result: localResult } = renderHook(() => useAuthManager());
      act(() => {
        localResult.current.loginWithAuth0();
      });
      expect(mockLoginWithRedirect).not.toHaveBeenCalled();

      mockIsAuth0Configured.mockReturnValue(true);
      const { result: auth0Result } = renderHook(() => useAuthManager());
      act(() => {
        auth0Result.current.loginWithAuth0();
      });
      expect(mockLoginWithRedirect).toHaveBeenCalledTimes(1);
    });

    it('loginLocal authenticates via server endpoint, handles 403 USER_DEACTIVATED, and falls back on network error', async () => {
      // 1. Server returns 200 with user
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({
          user: {
            id: 'usr_srv',
            email: 'dev@local.ares.app',
            name: 'Dev User',
            role: UserRole.ADMIN,
            organizationId: 'org_dev',
          },
        })
      );

      const { result } = renderHook(() => useAuthManager());

      await act(async () => {
        await result.current.loginLocal(UserRole.ADMIN);
      });

      expect(result.current.isAuthenticated).toBe(true);
      expect(result.current.user?.id).toBe('usr_srv');
      expect(result.current.user?.organization_id).toBe('org_dev');
      expect(result.current.authError).toBeNull();

      // 2. Server returns 403 USER_DEACTIVATED
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({ code: 'USER_DEACTIVATED' }, 403)
      );

      await act(async () => {
        await result.current.loginLocal(UserRole.ANALYST);
      });

      expect(result.current.authError).toBe(AUTH_ERROR_MESSAGES.USER_DEACTIVATED);

      // 2b. Server HTTP 500 surfaces authError and does NOT fall back to local session
      vi.mocked(globalThis.fetch).mockResolvedValueOnce(
        createJsonResponse({ message: 'Server error' }, 500)
      );

      await act(async () => {
        await result.current.loginLocal(UserRole.ANALYST);
      });

      expect(mockAuthServiceInitLocalSession).not.toHaveBeenCalled();
      expect(result.current.authError).toBe('Server error');

      // 3. Network error falls back to AuthService.initLocalSession
      vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await act(async () => {
        await result.current.loginLocal(UserRole.ANALYST);
      });

      expect(mockAuthServiceInitLocalSession).toHaveBeenCalledWith(UserRole.ANALYST);
      expect(result.current.user?.id).toBe('local_analyst');
    });

    it('getAccessToken returns token in Auth0 mode and null in local mode', async () => {
      const { result: localResult } = renderHook(() => useAuthManager());
      await expect(localResult.current.getAccessToken()).resolves.toBeNull();

      mockIsAuth0Configured.mockReturnValue(true);
      mockUseAuth0.mockReturnValue({
        isAuthenticated: true,
        isLoading: false,
        user: {
          sub: 'auth0|tok',
          email: 'tok@example.com',
          'https://ares.app/org_id': 'org_tok',
        },
        loginWithRedirect: mockLoginWithRedirect,
        logout: mockAuth0Logout,
        getAccessTokenSilently: mockGetAccessTokenSilently,
      });

      const { result: auth0Result } = renderHook(() => useAuthManager());
      await expect(auth0Result.current.getAccessToken()).resolves.toBe('auth0-access-token');
      expect(mockSetAuthTokenProvider).toHaveBeenCalled();
    });
  });
});
