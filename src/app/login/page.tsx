import { Suspense } from 'react';
import { LoginForm } from '@/components/AuthForms';
import AuthPageFrame from '@/components/AuthPageFrame';

export const metadata = { title: 'Log in' };
export default function Page() { return <AuthPageFrame><Suspense><LoginForm /></Suspense></AuthPageFrame>; }
