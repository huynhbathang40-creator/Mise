import { createClient } from '@supabase/supabase-js';
export const auth = () => createClient(location.origin, 'publishable', { auth: { flowType: 'pkce' } });
