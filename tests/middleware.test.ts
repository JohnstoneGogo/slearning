import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { authRedirect } from '../src/middleware';

test('middleware redirects unauthenticated protected-page requests to login', () => {
  const response = authRedirect(new NextRequest('http://localhost/dashboard'), false);
  assert.equal(response?.headers.get('location'), 'http://localhost/login?next=%2Fdashboard');
});

test('middleware allows login pages even when a Supabase session is present', () => {
  const response = authRedirect(new NextRequest('http://localhost/login'), true);
  assert.equal(response, null);
});

test('middleware redirects unauthenticated admin requests to the admin login page', () => {
  const response = authRedirect(new NextRequest('http://localhost/admin/courses'), false);
  assert.equal(response?.headers.get('location'), 'http://localhost/admin-login?next=%2Fadmin%2Fcourses');
});
