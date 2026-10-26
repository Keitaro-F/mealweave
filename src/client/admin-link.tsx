'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from './api';

// AuthGate remounts this component when the signed-in user changes.
export function AdminLink() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<{ isAdmin: boolean }>('/api/admin/access')
      .then(result => { if (active) setIsAdmin(result.isAdmin); })
      .catch(() => { if (active) setIsAdmin(false); });
    return () => { active = false; };
  }, []);

  return isAdmin ? <a href="/admin/invitations">ユーザー招待</a> : null;
}
