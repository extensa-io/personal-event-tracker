# RBAC Implementation Summary

## Overview

Role-Based Access Control (RBAC) has been successfully implemented to allow any @mongodb.com user to view the site, while restricting create/update/delete operations to registered editors and admins.

## Implementation Details

### 1. User Roles

Three roles have been defined in `src/server/models/user.ts`:

- **Viewer**: Read-only access (default for new @mongodb.com users)
- **Editor**: Full CRUD operations on events/sessions/presentations
- **Admin**: Editor permissions + user management capabilities

### 2. Permission System

**File**: `src/lib/permissions.ts`

Defines five permissions:
- READ
- CREATE
- UPDATE
- DELETE
- MANAGE_USERS

### 3. Authentication Updates

**Files Modified**:
- `src/auth.ts` - Auto-creates users with Viewer role on first sign-in
- `src/types/next-auth.d.ts` - Extends NextAuth types to include role
- `src/auth.config.ts` - Protects /admin routes for Admin role only

**Key Changes**:
- Removed user allowlist
- Any @mongodb.com email can sign in
- Users auto-created with Viewer role
- Session includes user role and ID

### 4. Authorization Layer

**File**: `src/lib/auth.ts`

New `withAuthorization()` function:
- Checks API key auth first (grants Editor permissions for backward compatibility)
- Falls back to session auth
- Validates user has required permission
- Returns 401 for unauthenticated, 403 for insufficient permissions

### 5. API Routes

All API routes updated to use `withAuthorization()`:

- `GET` endpoints require `Permissions.READ`
- `POST` endpoints require `Permissions.CREATE`
- `PUT` endpoints require `Permissions.UPDATE`
- `DELETE` endpoints require `Permissions.DELETE`

**Files Updated**:
- `src/app/api/events/**/*.ts`
- `src/app/api/presentations/**/*.ts`

### 6. Admin User Management

**New Files**:
- `src/app/api/admin/users/route.ts` - List all users
- `src/app/api/admin/users/[userId]/role/route.ts` - Update user role
- `src/app/admin/users/page.tsx` - Admin UI
- `src/components/admin/UserManagementTable.tsx` - User management table

**Features**:
- View all users with their roles
- Change user roles via dropdown
- Prevent self-demotion
- Optimistic UI updates

### 7. Frontend UI Updates

**Client Permission Helpers** (`src/lib/client/permissions.ts`):
- `canCreateContent(role)` - Check if user can create
- `canEditContent(role)` - Check if user can edit
- `canDeleteContent(role)` - Check if user can delete
- `canManageUsers(role)` - Check if user can manage users
- `getRoleBadgeColor(role)` - Get badge styling
- `getRoleDisplayName(role)` - Get display name

**UI Changes**:
- Role badges displayed in all page headers
- "Add Event" button hidden from Viewers
- Edit/Delete buttons hidden from Viewers in EventCard
- "Users" navigation link shown only to Admins

**Files Updated**:
- `src/app/page.tsx`
- `src/app/events/layout.tsx`
- `src/app/stats/layout.tsx`
- `src/components/EventCard.tsx`
- `src/components/EventsList.tsx`
- `src/components/Navigation.tsx`

### 8. Database Scripts

**New Scripts**:
- `src/scripts/migrateUserRoles.ts` - Add role field to existing users
- `src/scripts/seedAdmin.ts` - Promote user to admin

**New NPM Commands**:
```bash
npm run migrate-roles           # Add role field to existing users
npm run seed-admin <email>      # Promote a user to admin
```

### 9. Middleware

**File**: `src/auth.config.ts`

Admin route protection:
- `/admin/*` routes require authentication
- Non-admin users redirected to home page

### 10. Error Handling

**File**: `src/app/auth/error/page.tsx`

New error type:
- `InvalidDomain` - "Only @mongodb.com email addresses are allowed"

### 11. Tests

**New Test Files**:
- `tests/permissions.test.ts` - Permission system unit tests
- `tests/admin.test.ts` - Admin API integration tests

All permission tests pass successfully.

## Migration Steps

To enable RBAC in your environment:

1. **Migrate existing users**:
   ```bash
   npm run migrate-roles
   ```

2. **Create your first admin**:
   ```bash
   npm run seed-admin your.email@mongodb.com
   ```

3. **Sign in and manage users**:
   - Sign in with the admin account
   - Navigate to `/admin/users`
   - Promote editors as needed

## Access Model

### Viewer (Default)
- ✅ View all events, sessions, presentations, and stats
- ❌ Cannot create, edit, or delete content
- ❌ Cannot access admin pages

### Editor
- ✅ All Viewer permissions
- ✅ Create new events, sessions, presentations
- ✅ Edit existing content
- ✅ Delete content
- ❌ Cannot manage users

### Admin
- ✅ All Editor permissions
- ✅ Access user management page
- ✅ Change user roles
- ❌ Cannot change own role (prevents accidental lockout)

### API Keys
- Continue to work with **Editor** level permissions (backward compatible)

## Security Notes

- Role stored in session JWT (validated server-side)
- All permission checks happen server-side
- Client-side helpers are UI-only (buttons/links)
- Admin self-demotion prevented
- Domain restriction enforced (@mongodb.com only)
- API routes return 401 (not authenticated) or 403 (insufficient permissions)

## Verification Checklist

- [x] New @mongodb.com users auto-created as Viewers
- [x] Viewers can view but not modify content
- [x] Editors can perform all CRUD operations
- [x] Admins can access user management page
- [x] API keys maintain Editor permissions
- [x] Admin routes blocked for non-admins
- [x] Self-demotion prevented
- [x] Role badges displayed in headers
- [x] Action buttons conditionally shown
- [x] Permission tests pass
- [x] TypeScript compiles without errors
