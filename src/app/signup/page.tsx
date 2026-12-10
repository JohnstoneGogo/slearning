import { Suspense } from 'react';
import { SignupForm } from '@/components/AuthForms';
import AuthPageFrame from '@/components/AuthPageFrame';

export const metadata = { title: 'Sign up' };
export default function Page() { return <AuthPageFrame><Suspense><SignupForm /></Suspense></AuthPageFrame>; }
