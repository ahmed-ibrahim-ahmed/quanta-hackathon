-- ============================================================================
-- QUANTA — Supabase Storage & Email Template Setup
-- Run this in the Supabase SQL Editor (Dashboard > SQL Editor)
-- ============================================================================

-- ============================================================================
-- SECTION 1: Storage Bucket for Listing Images
-- ============================================================================

-- Create a public bucket for listing images
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'listing-images',
  'listing-images',
  true,
  5242880, -- 5MB max file size
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
ON CONFLICT (id) DO NOTHING;

-- Allow authenticated users to upload images
CREATE POLICY "Authenticated users can upload listing images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'listing-images');

-- Allow public read access to listing images
CREATE POLICY "Public can view listing images"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'listing-images');

-- Allow users to delete their own uploaded images
CREATE POLICY "Users can delete their own listing images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'listing-images' AND auth.uid()::text = (storage.foldername(name))[1]);


-- ============================================================================
-- SECTION 2: Email Template Configuration
-- ============================================================================
-- NOTE: Email templates must be configured in the Supabase Dashboard:
-- 1. Go to: Authentication > Email Templates
-- 2. Update the "Confirm signup" template:
--    - Subject: "مرحباً بك في Quanta — تأكيد البريد الإلكتروني"
--    - Body (HTML):
/*
<div style="font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; direction: rtl; max-width: 500px; margin: 0 auto; padding: 32px 24px; background: #f8fafc;">
  <div style="text-align: center; margin-bottom: 24px;">
    <h1 style="color: #1E40AF; font-size: 28px; font-weight: 800; margin: 0;">Quanta</h1>
    <p style="color: #64748B; font-size: 14px; margin-top: 4px;">سوق الهواتف الذكية في السودان</p>
  </div>
  <div style="background: white; border-radius: 12px; padding: 24px; box-shadow: 0 1px 4px rgba(0,0,0,0.06);">
    <h2 style="color: #0F172A; font-size: 18px; margin: 0 0 12px;">مرحباً بك! 👋</h2>
    <p style="color: #64748B; font-size: 14px; line-height: 24px; margin: 0 0 20px;">
      شكراً لتسجيلك في <strong>Quanta</strong>. لتأكيد بريدك الإلكتروني وتفعيل حسابك، اضغط على الزر أدناه:
    </p>
    <div style="text-align: center;">
      <a href="{{ .ConfirmationURL }}" style="display: inline-block; background: #1E40AF; color: white; padding: 14px 32px; border-radius: 12px; font-weight: 700; font-size: 16px; text-decoration: none;">
        تأكيد البريد الإلكتروني
      </a>
    </div>
    <p style="color: #94A3B8; font-size: 12px; text-align: center; margin-top: 20px;">
      إذا لم تقم بإنشاء هذا الحساب، يمكنك تجاهل هذه الرسالة.
    </p>
  </div>
  <p style="color: #94A3B8; font-size: 11px; text-align: center; margin-top: 16px;">
    © Quanta — منصة الهواتف الذكية
  </p>
</div>
*/
-- 
-- 3. Update "Sender name" in: Settings > Authentication > SMTP Settings
--    Change from "Supabase" to "Quanta"
--    Or configure a custom SMTP server with your own domain
--
-- 4. For SMS/Phone Auth:
--    Go to: Authentication > Providers > Phone
--    Enable Phone provider
--    Choose a provider (Twilio, MessageBird, or Vonage)
--    Configure with your credentials
-- ============================================================================
