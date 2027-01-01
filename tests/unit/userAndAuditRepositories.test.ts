// @vitest-environment node
import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockPrismaUser,
  mockPrismaOrganization,
  mockPrismaOrganizationInvitation,
  mockPrismaAuditLog,
  mockExecuteRaw,
  mockTransaction,
} = vi.hoisted(() => ({
  mockPrismaUser: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
  },
  mockPrismaOrganization: {
    create: vi.fn(),
    upsert: vi.fn(),
  },
  mockPrismaOrganizationInvitation: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  mockPrismaAuditLog: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  mockExecuteRaw: vi.fn(),
  mockTransaction: vi.fn(),
}));

vi.mock('../../utils/db', () => ({
  default: {
    user: mockPrismaUser,
    organization: mockPrismaOrganization,
    organizationInvitation: mockPrismaOrganizationInvitation,
    auditLog: mockPrismaAuditLog,
    $executeRaw: mockExecuteRaw,
    $transaction: mockTransaction,
  },
}));

import { UserRepository, ALLOWED_INVITATION_ROLES } from '../../repositories/userRepository';
import { AuditLogRepository } from '../../repositories/auditLogRepository';

describe('UserRepository', () => {
  const mockTxClient = {
    user: mockPrismaUser,
    organization: mockPrismaOrganization,
    organizationInvitation: mockPrismaOrganizationInvitation,
    auditLog: mockPrismaAuditLog,
    $executeRaw: mockExecuteRaw,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (cb: (tx: typeof mockTxClient) => Promise<unknown>) =>
      cb(mockTxClient)
    );
  });

  describe('create & basic finders', () => {
    it('creates a user with normalized email and trimmed orgId', async () => {
      mockPrismaUser.create.mockResolvedValue({ id: 'u1', email: 'alice@example.com', orgId: 'org-1' });

      const user = await UserRepository.create({
        email: '  Alice@Example.COM ',
        name: 'Alice',
        role: 'analyst',
        orgId: ' org-1 ',
      });

      expect(mockPrismaUser.create).toHaveBeenCalledWith({
        data: {
          email: 'alice@example.com',
          name: 'Alice',
          role: 'analyst',
          orgId: 'org-1',
        },
      });
      expect(user.id).toBe('u1');
    });

    it('rejects create when orgId is missing or default_org', async () => {
      await expect(
        UserRepository.create({ email: 'a@b.com', role: 'analyst', orgId: '   ' })
      ).rejects.toThrow('Organization ID (orgId) is required');

      await expect(
        UserRepository.create({ email: 'a@b.com', role: 'analyst', orgId: 'default_org' })
      ).rejects.toThrow('LEGACY_ORG_MIGRATION_REQUIRED');
    });

    it('findById queries by id', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({ id: 'u1' });
      const res = await UserRepository.findById('u1');
      expect(mockPrismaUser.findUnique).toHaveBeenCalledWith({ where: { id: 'u1' } });
      expect(res).toEqual({ id: 'u1' });
    });

    it('findByIdInOrg scopes to orgId and active users', async () => {
      mockPrismaUser.findFirst.mockResolvedValue({ id: 'u1', orgId: 'org-1' });
      const res = await UserRepository.findByIdInOrg('u1', ' org-1 ');
      expect(mockPrismaUser.findFirst).toHaveBeenCalledWith({
        where: { id: 'u1', orgId: 'org-1', disabledAt: null },
      });
      expect(res).toEqual({ id: 'u1', orgId: 'org-1' });
    });

    it('findByIdInOrg rejects missing or default_org orgId', async () => {
      await expect(UserRepository.findByIdInOrg('u1', '')).rejects.toThrow(
        'Organization ID (orgId) is required'
      );
      await expect(UserRepository.findByIdInOrg('u1', 'default_org')).rejects.toThrow(
        'LEGACY_ORG_MIGRATION_REQUIRED'
      );
    });

    it('findByEmail normalizes email', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({ id: 'u1' });
      await UserRepository.findByEmail('  USER@Example.com ');
      expect(mockPrismaUser.findUnique).toHaveBeenCalledWith({
        where: { email: 'user@example.com' },
      });
    });

    it('findByEmailInOrg normalizes email and scopes to orgId', async () => {
      mockPrismaUser.findFirst.mockResolvedValue({ id: 'u1' });
      await UserRepository.findByEmailInOrg('  USER@Example.com ', 'org-1');
      expect(mockPrismaUser.findFirst).toHaveBeenCalledWith({
        where: { email: 'user@example.com', orgId: 'org-1', disabledAt: null },
      });
    });

    it('findByAuth0Sub queries by auth0Sub', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({ id: 'u1', auth0Sub: 'auth0|123' });
      const res = await UserRepository.findByAuth0Sub('auth0|123');
      expect(mockPrismaUser.findUnique).toHaveBeenCalledWith({ where: { auth0Sub: 'auth0|123' } });
      expect(res).toEqual({ id: 'u1', auth0Sub: 'auth0|123' });
    });

    it('findByOrgId returns active users ordered by createdAt desc', async () => {
      mockPrismaUser.findMany.mockResolvedValue([{ id: 'u1' }]);
      const res = await UserRepository.findByOrgId(' org-1 ');
      expect(mockPrismaUser.findMany).toHaveBeenCalledWith({
        where: { orgId: 'org-1', disabledAt: null },
        orderBy: { createdAt: 'desc' },
      });
      expect(res).toEqual([{ id: 'u1' }]);
    });

    it('countByOrgId counts active users in org', async () => {
      mockPrismaUser.count.mockResolvedValue(4);
      const count = await UserRepository.countByOrgId('org-1');
      expect(mockPrismaUser.count).toHaveBeenCalledWith({
        where: { orgId: 'org-1', disabledAt: null },
      });
      expect(count).toBe(4);
    });
  });

  describe('updateInOrg, updateLastLogin, deleteInOrg, countActiveAdminsInOrg, acquireOrgAdminLock', () => {
    it('updateInOrg updates matching active user and returns refreshed record', async () => {
      mockPrismaUser.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaUser.findFirst.mockResolvedValue({ id: 'u1', role: 'admin', orgId: 'org-1' });

      const updated = await UserRepository.updateInOrg('u1', 'org-1', { role: 'admin' });
      expect(mockPrismaUser.updateMany).toHaveBeenCalledWith({
        where: { id: 'u1', orgId: 'org-1', disabledAt: null },
        data: { role: 'admin' },
      });
      expect(mockPrismaUser.findFirst).toHaveBeenCalledWith({
        where: { id: 'u1', orgId: 'org-1', disabledAt: null },
      });
      expect(updated).toEqual({ id: 'u1', role: 'admin', orgId: 'org-1' });
    });

    it('updateInOrg returns null when no active user in org matched', async () => {
      mockPrismaUser.updateMany.mockResolvedValue({ count: 0 });

      const updated = await UserRepository.updateInOrg('u1', 'org-1', { name: 'New' });
      expect(updated).toBeNull();
      expect(mockPrismaUser.findFirst).not.toHaveBeenCalled();
    });

    it('updateLastLogin updates lastLogin timestamp by id', async () => {
      mockPrismaUser.update.mockResolvedValue({ id: 'u1' });
      await UserRepository.updateLastLogin('u1');
      expect(mockPrismaUser.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { lastLogin: expect.any(Date) },
      });
    });

    it('deleteInOrg soft-deletes active user and returns boolean', async () => {
      mockPrismaUser.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

      expect(await UserRepository.deleteInOrg('u1', 'org-1')).toBe(true);
      expect(mockPrismaUser.updateMany).toHaveBeenCalledWith({
        where: { id: 'u1', orgId: 'org-1', disabledAt: null },
        data: { disabledAt: expect.any(Date) },
      });
      expect(await UserRepository.deleteInOrg('u2', 'org-1')).toBe(false);
    });

    it('countActiveAdminsInOrg excludes specified user id', async () => {
      mockPrismaUser.count.mockResolvedValue(2);
      const count = await UserRepository.countActiveAdminsInOrg('org-1', 'u-exclude');
      expect(mockPrismaUser.count).toHaveBeenCalledWith({
        where: {
          orgId: 'org-1',
          role: 'admin',
          disabledAt: null,
          id: { not: 'u-exclude' },
        },
      });
      expect(count).toBe(2);
    });

    it('acquireOrgAdminLock validates orgId and executes advisory lock query', async () => {
      mockExecuteRaw.mockResolvedValue(1);
      await UserRepository.acquireOrgAdminLock('org-1');
      expect(mockExecuteRaw).toHaveBeenCalledTimes(1);

      await expect(UserRepository.acquireOrgAdminLock('')).rejects.toThrow(
        'Organization ID (orgId) is required'
      );
      await expect(UserRepository.acquireOrgAdminLock('default_org')).rejects.toThrow(
        'LEGACY_ORG_MIGRATION_REQUIRED'
      );
    });
  });

  describe('resolveAuth0User', () => {
    it('returns existing active user by auth0Sub and updates lastLogin when email unchanged', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({
        id: 'u1',
        auth0Sub: 'auth0|1',
        email: 'alice@example.com',
        orgId: 'org-1',
        disabledAt: null,
      });
      mockPrismaUser.update.mockResolvedValue({ id: 'u1', email: 'alice@example.com' });

      const user = await UserRepository.resolveAuth0User({
        sub: 'auth0|1',
        email: 'ALICE@example.com',
        emailVerified: true,
      });

      expect(mockPrismaUser.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { lastLogin: expect.any(Date) },
      });
      expect(user.id).toBe('u1');
    });

    it('syncs verified email when existing user email changed', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({
        id: 'u1',
        auth0Sub: 'auth0|1',
        email: 'old@example.com',
        orgId: 'org-1',
        disabledAt: null,
      });
      mockPrismaUser.update.mockResolvedValue({ id: 'u1', email: 'new@example.com' });

      const user = await UserRepository.resolveAuth0User({
        sub: 'auth0|1',
        email: '  New@Example.com ',
        emailVerified: true,
      });

      expect(mockPrismaUser.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: {
          email: 'new@example.com',
          emailVerified: true,
          lastLogin: expect.any(Date),
        },
      });
      expect(user.email).toBe('new@example.com');
    });

    it('throws USER_DEACTIVATED for disabled user', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({
        id: 'u1',
        auth0Sub: 'auth0|1',
        email: 'a@b.com',
        orgId: 'org-1',
        disabledAt: new Date(),
      });

      await expect(
        UserRepository.resolveAuth0User({ sub: 'auth0|1', email: 'a@b.com', emailVerified: true })
      ).rejects.toThrow('USER_DEACTIVATED');
    });

    it('throws LEGACY_ORG_MIGRATION_REQUIRED for existing default_org user', async () => {
      mockPrismaUser.findUnique.mockResolvedValue({
        id: 'u1',
        auth0Sub: 'auth0|1',
        email: 'a@b.com',
        orgId: 'default_org',
        disabledAt: null,
      });

      await expect(
        UserRepository.resolveAuth0User({ sub: 'auth0|1', email: 'a@b.com', emailVerified: true })
      ).rejects.toThrow('LEGACY_ORG_MIGRATION_REQUIRED');
    });

    it('requires verified email for new user provisioning', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);

      await expect(
        UserRepository.resolveAuth0User({ sub: 'auth0|new', email: 'a@b.com', emailVerified: false })
      ).rejects.toThrow('Verified email claim is required');
    });

    it('blocks auto-linking when email exists without auth0Sub', async () => {
      mockPrismaUser.findUnique
        .mockResolvedValueOnce(null) // by auth0Sub
        .mockResolvedValueOnce({ id: 'u-existing', email: 'a@b.com', auth0Sub: null }); // by email

      await expect(
        UserRepository.resolveAuth0User({ sub: 'auth0|new', email: 'a@b.com', emailVerified: true })
      ).rejects.toThrow('explicit account linking required');
    });

    it('throws ONBOARDING_REQUIRED when new user has no orgId', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);

      await expect(
        UserRepository.resolveAuth0User({ sub: 'auth0|new', email: 'a@b.com', emailVerified: true })
      ).rejects.toThrow('ONBOARDING_REQUIRED');
    });

    it('throws LEGACY_ORG_MIGRATION_REQUIRED when new user orgId is default_org', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);

      await expect(
        UserRepository.resolveAuth0User({
          sub: 'auth0|new',
          email: 'a@b.com',
          emailVerified: true,
          orgId: 'default_org',
        })
      ).rejects.toThrow('LEGACY_ORG_MIGRATION_REQUIRED');
    });

    it('provisions new user when orgId is provided', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaOrganization.upsert.mockResolvedValue({ id: 'org-1' });
      mockPrismaUser.create.mockResolvedValue({ id: 'u-new', role: 'analyst', orgId: 'org-1' });

      const user = await UserRepository.resolveAuth0User({
        sub: 'auth0|new',
        email: 'new@example.com',
        emailVerified: true,
        name: 'New User',
        orgId: 'org-1',
      });

      expect(mockPrismaOrganization.upsert).toHaveBeenCalledWith({
        where: { id: 'org-1' },
        update: {},
        create: { id: 'org-1', name: 'org-1', createdBy: 'auth0|new' },
      });
      expect(mockPrismaUser.create).toHaveBeenCalledWith({
        data: {
          auth0Sub: 'auth0|new',
          email: 'new@example.com',
          emailVerified: true,
          name: 'New User',
          role: 'analyst',
          orgId: 'org-1',
          lastLogin: expect.any(Date),
        },
      });
      expect(user.id).toBe('u-new');
    });

    it('handles P2002 race condition by returning raced active user', async () => {
      mockPrismaUser.findUnique
        .mockResolvedValueOnce(null) // by sub
        .mockResolvedValueOnce(null) // by email
        .mockResolvedValueOnce({ id: 'u-raced', orgId: 'org-1', disabledAt: null }); // after P2002
      mockPrismaOrganization.upsert.mockResolvedValue({ id: 'org-1' });
      mockPrismaUser.create.mockRejectedValue({ code: 'P2002' });

      const user = await UserRepository.resolveAuth0User({
        sub: 'auth0|race',
        email: 'race@example.com',
        emailVerified: true,
        orgId: 'org-1',
      });

      expect(user.id).toBe('u-raced');
    });
  });

  describe('createOrganizationWithAdmin', () => {
    it('creates organization, admin user, and audit logs atomically', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaOrganization.create.mockImplementation(async ({ data }) => data);
      mockPrismaUser.create.mockImplementation(async ({ data }) => ({ id: 'u-admin', ...data }));
      mockPrismaAuditLog.create.mockResolvedValue({ id: 'log-1' });

      const longUa = 'x'.repeat(600);
      const result = await UserRepository.createOrganizationWithAdmin({
        auth0Sub: 'auth0|admin',
        email: '  Admin@Example.com ',
        name: '  Alice Admin  ',
        organizationName: '  Acme Sec  ',
        ipAddress: '1.2.3.4',
        userAgent: longUa,
      });

      expect(result.organization.name).toBe('Acme Sec');
      expect(result.organization.id).toMatch(/^org_[0-9a-f]{32}$/);
      expect(result.user.role).toBe('admin');
      expect(result.user.email).toBe('admin@example.com');
      expect(result.user.name).toBe('Alice Admin');
      expect(mockPrismaAuditLog.create).toHaveBeenCalledTimes(2);
      expect(mockPrismaAuditLog.create.mock.calls[0][0].data.action).toBe('organization_created');
      expect(mockPrismaAuditLog.create.mock.calls[0][0].data.userAgent).toHaveLength(500);
      expect(mockPrismaAuditLog.create.mock.calls[1][0].data.action).toBe('user_created');
    });

    it('rejects empty organizationName, auth0Sub, or email', async () => {
      await expect(
        UserRepository.createOrganizationWithAdmin({
          auth0Sub: 'auth0|1',
          email: 'a@b.com',
          organizationName: '   ',
        })
      ).rejects.toThrow('auth0Sub, email, and organizationName are required');
    });

    it('throws USER_DEACTIVATED when existing user by sub or email is disabled', async () => {
      mockPrismaUser.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: new Date() });
      await expect(
        UserRepository.createOrganizationWithAdmin({
          auth0Sub: 'auth0|1',
          email: 'a@b.com',
          organizationName: 'Acme',
        })
      ).rejects.toThrow('USER_DEACTIVATED');

      mockPrismaUser.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'u2', disabledAt: new Date() });
      await expect(
        UserRepository.createOrganizationWithAdmin({
          auth0Sub: 'auth0|2',
          email: 'a@b.com',
          organizationName: 'Acme',
        })
      ).rejects.toThrow('USER_DEACTIVATED');
    });

    it('throws ALREADY_PROVISIONED on existing sub or P2002, and IDENTITY_LINK_REQUIRED on existing email', async () => {
      mockPrismaUser.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: null });
      await expect(
        UserRepository.createOrganizationWithAdmin({
          auth0Sub: 'auth0|1',
          email: 'a@b.com',
          organizationName: 'Acme',
        })
      ).rejects.toThrow('ALREADY_PROVISIONED');

      mockPrismaUser.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'u2', disabledAt: null });
      await expect(
        UserRepository.createOrganizationWithAdmin({
          auth0Sub: 'auth0|2',
          email: 'a@b.com',
          organizationName: 'Acme',
        })
      ).rejects.toThrow('IDENTITY_LINK_REQUIRED');

      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaOrganization.create.mockRejectedValue({ code: 'P2002' });
      await expect(
        UserRepository.createOrganizationWithAdmin({
          auth0Sub: 'auth0|3',
          email: 'c@b.com',
          organizationName: 'Acme',
        })
      ).rejects.toThrow('ALREADY_PROVISIONED');
    });
  });

  describe('invitations (create, list, revoke, revokePendingByCreator)', () => {
    it('createInvitation stores SHA-256 tokenHash and normalizes invitedEmail', async () => {
      mockPrismaOrganizationInvitation.create.mockImplementation(async ({ data }) => ({
        id: 'inv-1',
        ...data,
      }));

      const { invitation, token } = await UserRepository.createInvitation({
        orgId: 'org-1',
        invitedEmail: '  Invitee@Example.com ',
        role: 'red_team_lead',
        createdBy: 'u-admin',
        expiresInHours: 24,
      });

      const expectedHash = crypto.createHash('sha256').update(token).digest('hex');
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(invitation.tokenHash).toBe(expectedHash);
      expect(invitation.invitedEmail).toBe('invitee@example.com');
      expect(invitation.role).toBe('red_team_lead');
    });

    it('createInvitation validates orgId and role, and defaults non-positive expiry to 72h', async () => {
      await expect(
        UserRepository.createInvitation({ orgId: '', role: 'analyst', createdBy: 'u1' })
      ).rejects.toThrow('Organization ID (orgId) is required');

      await expect(
        UserRepository.createInvitation({ orgId: 'org-1', role: 'superadmin', createdBy: 'u1' })
      ).rejects.toThrow(`INVALID_ROLE: Role must be one of ${ALLOWED_INVITATION_ROLES.join(', ')}`);

      mockPrismaOrganizationInvitation.create.mockImplementation(async ({ data }) => data);
      const before = Date.now();
      const { invitation } = await UserRepository.createInvitation({
        orgId: 'org-1',
        role: 'viewer',
        createdBy: 'u1',
        expiresInHours: -5,
      });
      const diffHours = (invitation.expiresAt.getTime() - before) / (60 * 60 * 1000);
      expect(diffHours).toBeGreaterThanOrEqual(71.9);
      expect(diffHours).toBeLessThanOrEqual(72.1);
    });

    it('listInvitations enforces orgId and omits tokenHash from select', async () => {
      await expect(UserRepository.listInvitations('')).rejects.toThrow(
        'Organization ID (orgId) is required'
      );

      mockPrismaOrganizationInvitation.findMany.mockResolvedValue([{ id: 'inv-1' }]);
      const list = await UserRepository.listInvitations('org-1');
      expect(list).toEqual([{ id: 'inv-1' }]);
      const callArgs = mockPrismaOrganizationInvitation.findMany.mock.calls[0][0];
      expect(callArgs.where).toEqual({ orgId: 'org-1' });
      expect(callArgs.select.tokenHash).toBeUndefined();
    });

    it('revokeInvitation enforces orgId and returns boolean based on deleteMany count', async () => {
      await expect(UserRepository.revokeInvitation('inv-1', '')).rejects.toThrow(
        'Organization ID (orgId) is required'
      );

      mockPrismaOrganizationInvitation.deleteMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      expect(await UserRepository.revokeInvitation('inv-1', 'org-1')).toBe(true);
      expect(await UserRepository.revokeInvitation('inv-2', 'org-1')).toBe(false);
    });

    it('revokePendingInvitationsByCreator deletes unredeemed invitations and handles missing delegate', async () => {
      await expect(UserRepository.revokePendingInvitationsByCreator('u1', '')).rejects.toThrow(
        'Organization ID (orgId) is required'
      );

      mockPrismaOrganizationInvitation.deleteMany.mockResolvedValue({ count: 3 });
      const count = await UserRepository.revokePendingInvitationsByCreator('u1', 'org-1');
      expect(count).toBe(3);
      expect(mockPrismaOrganizationInvitation.deleteMany).toHaveBeenCalledWith({
        where: { orgId: 'org-1', createdBy: 'u1', usedAt: null },
      });

      const zeroCount = await UserRepository.revokePendingInvitationsByCreator(
        'u1',
        'org-1',
        {} as unknown as Parameters<typeof UserRepository.revokePendingInvitationsByCreator>[2]
      );
      expect(zeroCount).toBe(0);
    });
  });

  describe('acceptInvitation', () => {
    it('redeems valid invitation, creates user, and logs audit event', async () => {
      mockPrismaUser.findUnique
        .mockResolvedValueOnce(null) // by sub
        .mockResolvedValueOnce(null) // by email
        .mockResolvedValueOnce({ id: 'u-inviter', orgId: 'org-1', disabledAt: null }); // inviter
      mockPrismaOrganizationInvitation.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaOrganizationInvitation.findUnique.mockResolvedValue({
        id: 'inv-1',
        orgId: 'org-1',
        invitedEmail: 'invitee@example.com',
        role: 'analyst',
        createdBy: 'u-inviter',
      });
      mockPrismaUser.create.mockResolvedValue({
        id: 'u-new',
        email: 'invitee@example.com',
        role: 'analyst',
        orgId: 'org-1',
      });
      mockPrismaAuditLog.create.mockResolvedValue({ id: 'log-1' });

      const res = await UserRepository.acceptInvitation({
        token: 'raw-token-123',
        auth0Sub: 'auth0|invitee',
        email: 'Invitee@Example.com',
        name: 'Invitee',
        ipAddress: '10.0.0.1',
        userAgent: 'Mozilla/5.0',
      });

      expect(res.user.id).toBe('u-new');
      expect(res.invitation.id).toBe('inv-1');
      expect(mockPrismaAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'org-1',
            actorId: 'u-new',
            action: 'invitation_accepted',
            target: 'inv-1',
          }),
        })
      );
    });

    it('rejects invalid or expired token when updateMany count is 0', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaOrganizationInvitation.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        UserRepository.acceptInvitation({
          token: 'bad-token',
          auth0Sub: 'auth0|1',
          email: 'a@b.com',
        })
      ).rejects.toThrow('INVALID_OR_EXPIRED_INVITATION');
    });

    it('rejects invitation when inviter is deactivated or in a different org', async () => {
      mockPrismaUser.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'u-inviter', orgId: 'org-1', disabledAt: new Date() });
      mockPrismaOrganizationInvitation.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaOrganizationInvitation.findUnique.mockResolvedValue({
        id: 'inv-1',
        orgId: 'org-1',
        invitedEmail: null,
        role: 'analyst',
        createdBy: 'u-inviter',
      });

      await expect(
        UserRepository.acceptInvitation({
          token: 'tok',
          auth0Sub: 'auth0|1',
          email: 'a@b.com',
        })
      ).rejects.toThrow('INVALID_OR_EXPIRED_INVITATION');
    });

    it('rejects INVITATION_EMAIL_MISMATCH when invitedEmail differs', async () => {
      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaOrganizationInvitation.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaOrganizationInvitation.findUnique.mockResolvedValue({
        id: 'inv-1',
        orgId: 'org-1',
        invitedEmail: 'expected@example.com',
        role: 'analyst',
        createdBy: 'u-inviter',
      });

      await expect(
        UserRepository.acceptInvitation({
          token: 'tok',
          auth0Sub: 'auth0|1',
          email: 'other@example.com',
        })
      ).rejects.toThrow('INVITATION_EMAIL_MISMATCH');
    });

    it('rejects USER_DEACTIVATED and ALREADY_PROVISIONED', async () => {
      mockPrismaUser.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: new Date() });
      await expect(
        UserRepository.acceptInvitation({ token: 'tok', auth0Sub: 'auth0|1', email: 'a@b.com' })
      ).rejects.toThrow('USER_DEACTIVATED');

      mockPrismaUser.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: null });
      await expect(
        UserRepository.acceptInvitation({ token: 'tok', auth0Sub: 'auth0|1', email: 'a@b.com' })
      ).rejects.toThrow('ALREADY_PROVISIONED');

      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaOrganizationInvitation.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaOrganizationInvitation.findUnique.mockResolvedValue({
        id: 'inv-1',
        orgId: 'org-1',
        invitedEmail: null,
        role: 'analyst',
        createdBy: 'u-inviter',
      });
      mockPrismaUser.create.mockRejectedValue({ code: 'P2002' });
      await expect(
        UserRepository.acceptInvitation({ token: 'tok', auth0Sub: 'auth0|1', email: 'a@b.com' })
      ).rejects.toThrow('ALREADY_PROVISIONED');
    });
  });

  describe('findOrCreateLocalDevUser', () => {
    it('updates lastLogin for existing active local dev user', async () => {
      mockPrismaOrganization.upsert.mockResolvedValue({ id: 'local_dev_org' });
      mockPrismaUser.findUnique.mockResolvedValue({ id: 'u-dev', disabledAt: null });
      mockPrismaUser.update.mockResolvedValue({ id: 'u-dev', role: 'analyst' });

      const user = await UserRepository.findOrCreateLocalDevUser();
      expect(mockPrismaUser.update).toHaveBeenCalledWith({
        where: { id: 'u-dev' },
        data: { lastLogin: expect.any(Date) },
      });
      expect(user.id).toBe('u-dev');
    });

    it('throws USER_DEACTIVATED if local dev user is disabled', async () => {
      mockPrismaOrganization.upsert.mockResolvedValue({ id: 'local_dev_org' });
      mockPrismaUser.findUnique.mockResolvedValue({ id: 'u-dev', disabledAt: new Date() });

      await expect(UserRepository.findOrCreateLocalDevUser()).rejects.toThrow('USER_DEACTIVATED');
    });

    it('creates least-privilege local dev user when none exists', async () => {
      mockPrismaOrganization.upsert.mockResolvedValue({ id: 'local_dev_org' });
      mockPrismaUser.findUnique.mockResolvedValue(null);
      mockPrismaUser.create.mockResolvedValue({
        id: 'u-dev-new',
        email: 'dev-analyst@local.ares.app',
        role: 'analyst',
        orgId: 'local_dev_org',
      });

      const user = await UserRepository.findOrCreateLocalDevUser();
      expect(mockPrismaUser.create).toHaveBeenCalledWith({
        data: {
          email: 'dev-analyst@local.ares.app',
          emailVerified: true,
          name: 'Local Dev Analyst',
          role: 'analyst',
          orgId: 'local_dev_org',
          lastLogin: expect.any(Date),
        },
      });
      expect(user.role).toBe('analyst');
    });
  });
});

describe('AuditLogRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('create throws when orgId is missing or blank', async () => {
    await expect(
      AuditLogRepository.create({
        orgId: '   ',
        actorId: 'u1',
        action: 'login',
        target: 'session',
      })
    ).rejects.toThrow('orgId is required for AuditLogRepository.create');
  });

  it('create inserts audit log with trimmed orgId and default empty details', async () => {
    mockPrismaAuditLog.create.mockResolvedValue({ id: 'log-1' });

    const res = await AuditLogRepository.create({
      orgId: ' org-1 ',
      actorId: 'u1',
      action: 'login',
      target: 'session',
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(mockPrismaAuditLog.create).toHaveBeenCalledWith({
      data: {
        orgId: 'org-1',
        actorId: 'u1',
        action: 'login',
        target: 'session',
        details: {},
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      },
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    });
    expect(res.id).toBe('log-1');
  });

  it('findMany enforces orgId and applies actorId, action, date range, and pagination', async () => {
    await expect(AuditLogRepository.findMany({ orgId: '' })).rejects.toThrow(
      'orgId is required for AuditLogRepository.findMany'
    );

    const startDate = new Date('2026-01-01T00:00:00Z');
    const endDate = new Date('2026-01-31T23:59:59Z');
    mockPrismaAuditLog.findMany.mockResolvedValue([{ id: 'log-1' }]);

    const logs = await AuditLogRepository.findMany(
      { orgId: ' org-1 ', actorId: 'u1', action: 'user_created', startDate, endDate },
      { skip: 10, take: 25 }
    );

    expect(mockPrismaAuditLog.findMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        actorId: 'u1',
        action: 'user_created',
        timestamp: { gte: startDate, lte: endDate },
      },
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
      orderBy: { timestamp: 'desc' },
      skip: 10,
      take: 25,
    });
    expect(logs).toEqual([{ id: 'log-1' }]);
  });

  it('findById enforces orgId and scopes query with findFirst', async () => {
    await expect(AuditLogRepository.findById('log-1', '')).rejects.toThrow(
      'orgId is required for AuditLogRepository.findById'
    );

    mockPrismaAuditLog.findFirst.mockResolvedValue({ id: 'log-1', orgId: 'org-1' });
    const log = await AuditLogRepository.findById('log-1', ' org-1 ');
    expect(mockPrismaAuditLog.findFirst).toHaveBeenCalledWith({
      where: { id: 'log-1', orgId: 'org-1' },
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    });
    expect(log?.id).toBe('log-1');
  });

  it('findByActorId enforces orgId and queries by actorId', async () => {
    await expect(AuditLogRepository.findByActorId('u1', '')).rejects.toThrow(
      'orgId is required for AuditLogRepository.findByActorId'
    );

    mockPrismaAuditLog.findMany.mockResolvedValue([]);
    await AuditLogRepository.findByActorId('u1', 'org-1', { skip: 0, take: 10 });
    expect(mockPrismaAuditLog.findMany).toHaveBeenCalledWith({
      where: { actorId: 'u1', orgId: 'org-1' },
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
      orderBy: { timestamp: 'desc' },
      skip: 0,
      take: 10,
    });
  });

  it('findByAction enforces orgId and queries by action', async () => {
    await expect(AuditLogRepository.findByAction('login', '')).rejects.toThrow(
      'orgId is required for AuditLogRepository.findByAction'
    );

    mockPrismaAuditLog.findMany.mockResolvedValue([]);
    await AuditLogRepository.findByAction('login', 'org-1', { skip: 5, take: 15 });
    expect(mockPrismaAuditLog.findMany).toHaveBeenCalledWith({
      where: { action: 'login', orgId: 'org-1' },
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
      orderBy: { timestamp: 'desc' },
      skip: 5,
      take: 15,
    });
  });

  it('count enforces orgId and applies filters', async () => {
    await expect(AuditLogRepository.count({ orgId: '' })).rejects.toThrow(
      'orgId is required for AuditLogRepository.count'
    );

    mockPrismaAuditLog.count.mockResolvedValue(42);
    const count = await AuditLogRepository.count({ orgId: 'org-1', action: 'login' });
    expect(mockPrismaAuditLog.count).toHaveBeenCalledWith({
      where: { orgId: 'org-1', action: 'login' },
    });
    expect(count).toBe(42);
  });
});
