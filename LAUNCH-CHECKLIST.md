# Launch checklist

## Now (no email needed)
- [ ] Supabase project `renewal-book`: Authentication > Sign In / Providers > Email: turn **Confirm email** off
- [ ] Authentication > URL Configuration: set Site URL and Redirect URL to the app's address
- [ ] Create your account, import your register, sign out and in again

## Before giving it to customers
- [ ] Email sending (SMTP) in Supabase
- [ ] Turn **Confirm email** back on
- [ ] Put the "Forgot password?" button back on the sign-in screen (the reset code is still in the app)
- [ ] Privacy policy and terms; check India's data protection law
- [ ] Paid hosting and database plan, own web address

## Until email is set up
Anyone can create an account with any email address. To reset a password, run this in the
Supabase SQL editor, with the person's email and a temporary password, then ask them to change it in Settings:

    update auth.users set encrypted_password = extensions.crypt('TEMP-PASSWORD', extensions.gen_salt('bf'))
    where email = 'person@example.com';
