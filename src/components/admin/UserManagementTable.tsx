'use client';

import { useState, useOptimistic } from 'react';
import { WithId } from 'mongodb';
import { IUser, UserRole } from '@/server/models/user';
import { getRoleBadgeColor, getRoleDisplayName } from '@/lib/client/permissions';

interface UserManagementTableProps {
  users: WithId<IUser>[];
  currentUserId: string;
}

export function UserManagementTable({ users, currentUserId }: UserManagementTableProps) {
  const [optimisticUsers, setOptimisticUsers] = useOptimistic(users);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRoleChange = async (userId: string, newRole: UserRole) => {
    setLoading(userId);
    setError(null);

    // Optimistic update
    setOptimisticUsers((prevUsers) =>
      prevUsers.map((user) =>
        user._id.toString() === userId ? { ...user, role: newRole } : user
      )
    );

    try {
      const response = await fetch(`/api/admin/users/${userId}/role`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to update role');
      }

      // Success - the optimistic update will persist
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
      // Revert optimistic update
      setOptimisticUsers(users);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
      {error && (
        <div className="bg-red-50 border-b border-red-100 px-6 py-4">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}

      <table className="min-w-full divide-y divide-gray-200">
        <thead className="bg-gray-50">
          <tr>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Email
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Name
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Role
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Last Login
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              Joined
            </th>
          </tr>
        </thead>
        <tbody className="bg-white divide-y divide-gray-200">
          {optimisticUsers.map((user) => {
            const userId = user._id.toString();
            const isCurrentUser = userId === currentUserId;
            const isLoading = loading === userId;

            return (
              <tr key={userId} className={isLoading ? 'opacity-50' : ''}>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-mongodb-evergreen">
                  {user.email}
                  {isCurrentUser && (
                    <span className="ml-2 text-xs text-mongodb-slate">(You)</span>
                  )}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-mongodb-slate">
                  {user.name}
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <select
                    value={user.role}
                    onChange={(e) => handleRoleChange(userId, e.target.value as UserRole)}
                    disabled={isCurrentUser || isLoading}
                    className={`text-sm font-medium rounded-md px-2 py-1 border-0 focus:ring-2 focus:ring-mongodb-green ${getRoleBadgeColor(
                      user.role
                    )} ${
                      isCurrentUser ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <option value={UserRole.Viewer}>{getRoleDisplayName(UserRole.Viewer)}</option>
                    <option value={UserRole.Editor}>{getRoleDisplayName(UserRole.Editor)}</option>
                    <option value={UserRole.Admin}>{getRoleDisplayName(UserRole.Admin)}</option>
                  </select>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-mongodb-slate">
                  {new Date(user.lastLoginAt).toLocaleDateString()}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-mongodb-slate">
                  {new Date(user.createdAt).toLocaleDateString()}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {optimisticUsers.length === 0 && (
        <div className="text-center py-12 text-mongodb-slate">
          No users found.
        </div>
      )}
    </div>
  );
}
