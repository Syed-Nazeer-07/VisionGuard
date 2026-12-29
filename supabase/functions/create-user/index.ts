import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Handle CORS
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    
    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error('Missing environment variables for Supabase.')
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })

    // Get the JWT from the request header to verify the caller is an Admin
    const authHeader = req.headers.get('Authorization')!
    const token = authHeader.replace('Bearer ', '')
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token)
    
    if (authError || !user) {
      throw new Error('Unauthorized')
    }

    // Verify caller is an Admin by checking their profile role
    const { data: profile } = await supabaseAdmin.from('profiles').select('role, status').eq('id', user.id).single()
    if (profile?.role !== 'Admin' || profile?.status === 'Disabled') {
      throw new Error('Forbidden: Only Admins can provision new users.')
    }

    // Parse the request
    const { email, name, organization, role } = await req.json()
    if (!email || !role) {
      throw new Error('Email and Role are required.')
    }
    if (!['Viewer', 'Operator', 'Supervisor', 'Admin'].includes(role)) {
      throw new Error('Unknown role.')
    }

    // The Admin vouches for the address, so no confirmation email is needed.
    const { data: userData, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: name, organization }
    })
    if (createError) throw createError
    const newUserId = userData.user.id

    // A database trigger has already added a Viewer profile; fill it in.
    const { error: profileError } = await supabaseAdmin.from('profiles').upsert({
      id: newUserId,
      email,
      name,
      organization,
      role,
      status: 'Active',
      invited_at: new Date().toISOString(),
      invited_by: user.id
    })

    // The Admin passes this one-time token on as a set-your-password link.
    const { data: linkData, error: linkError } = profileError
      ? { data: null, error: profileError }
      : await supabaseAdmin.auth.admin.generateLink({ type: 'recovery', email })

    if (linkError) {
      // Leave no half-made account behind.
      await supabaseAdmin.auth.admin.deleteUser(newUserId)
      throw linkError
    }

    // Audit Log
    await supabaseAdmin.from('audit_logs').insert({
      user_id: user.id,
      action: 'USER_INVITED',
      metadata: { target_user_id: newUserId, email, role }
    })

    return new Response(JSON.stringify({
      user: userData.user,
      token_hash: linkData?.properties?.hashed_token
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })

  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    })
  }
})
