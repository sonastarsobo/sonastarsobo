// Supabase project: dosbxrsayisyjmwovshc
export const SUPABASE_URL = 'https://dosbxrsayisyjmwovshc.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_Xd8Ysvbb4OmEZOjtYKNMCA_5vG9VC6T';

// Students log in with a username; behind the scenes it becomes username@this-domain (no email is sent).
export const STUDENT_EMAIL_DOMAIN = 'students.bodyquest.app';

// Where the .glb files come from. '' = the local /models folder.
// Now: the public "models" bucket in Supabase Storage (the site adds "models/<system>-<level>.glb").
export const MODELS_BASE_URL = 'https://dosbxrsayisyjmwovshc.supabase.co/storage/v1/object/public/';

// Optional: Cloudflare Turnstile site key for the "Join a class" form ('' = no CAPTCHA).
// Set the matching TURNSTILE_SECRET on the manage-students Edge Function.
export const TURNSTILE_SITE_KEY = '';

// Who parents and schools can contact about privacy (shown on privacy.html). '' = "contact your school".
export const PRIVACY_CONTACT_EMAIL = '';

// Bump this after uploading new model files, so browsers fetch the new ones instead of their cached copy.
export const MODELS_VERSION = '2';
