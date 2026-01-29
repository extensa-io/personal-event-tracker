'use client';

import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Suspense } from 'react';

function ErrorContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');

  const getErrorMessage = () => {
    switch (error) {
      case 'AccessDenied':
        return 'Your email is not authorized to access this application. Please contact the administrator.';
      case 'InvalidDomain':
        return 'Only @mongodb.com email addresses are allowed to sign in. Please use your MongoDB corporate account.';
      case 'Configuration':
        return 'There is a problem with the server configuration.';
      default:
        return 'An error occurred during authentication.';
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-mongodb-evergreen">
      <div className="max-w-md w-full space-y-8 p-10 bg-white rounded-2xl shadow-2xl text-center">
        <div>
          <div className="w-14 h-14 mx-auto mb-6 bg-red-100 rounded-xl flex items-center justify-center">
            <svg
              className="w-8 h-8 text-red-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-mongodb-evergreen">Access Denied</h1>
          <p className="mt-3 text-mongodb-slate">{getErrorMessage()}</p>
        </div>

        <Link
          href="/auth/signin"
          className="inline-block px-6 py-3 bg-mongodb-evergreen text-white font-medium rounded-xl hover:bg-mongodb-forest transition-colors"
        >
          Back to Sign In
        </Link>
      </div>
    </div>
  );
}

export default function ErrorPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-mongodb-evergreen"><div className="text-white">Loading...</div></div>}>
      <ErrorContent />
    </Suspense>
  );
}
