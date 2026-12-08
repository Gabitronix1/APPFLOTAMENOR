import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!

// Ingreso con RUT para las cuentas que tienen correo (@isidorachile.cl): una cuenta de
// Supabase tiene un solo correo, así que las creadas con usuario/correo no tienen el correo
// técnico `<rut>@rut.isidorachile.cl`. La app primero intenta ese correo técnico y, si no
// coincide, llama aquí: se busca la cuenta vinculada al RUT (operadores.rut → perfiles) y se
// inicia sesión con su correo real. El correo nunca se devuelve, solo la sesión, para no
// revelar a quién pertenece un RUT. No requiere sesión (verify_jwt = false).

const DOMINIO_RUT = 'rut.isidorachile.cl'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

function limpiarRut(valor: string): string {
  return valor.replace(/[^0-9kK]/g, '').toUpperCase()
}

function rutValido(limpio: string): boolean {
  if (limpio.length < 8 || limpio.length > 9) return false
  const cuerpo = limpio.slice(0, -1)
  if (!/^\d+$/.test(cuerpo)) return false
  let suma = 0
  let multiplo = 2
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * multiplo
    multiplo = multiplo === 7 ? 2 : multiplo + 1
  }
  const resto = 11 - (suma % 11)
  const dv = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto)
  return dv === limpio.slice(-1)
}

// Misma respuesta para RUT sin cuenta y para clave incorrecta (no se enumeran cuentas).
const CREDENCIALES = { ok: false, error: 'credenciales' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })

  try {
    const { rut: rutEntrada, password } = await req.json()
    if (typeof rutEntrada !== 'string' || typeof password !== 'string' || !password) {
      return jsonResponse(CREDENCIALES)
    }
    const limpio = limpiarRut(rutEntrada)
    if (!rutValido(limpio)) return jsonResponse(CREDENCIALES)
    const rut = `${limpio.slice(0, -1)}-${limpio.slice(-1)}`

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

    const { data: operadores, error: opError } = await admin.from('operadores').select('id').eq('rut', rut)
    if (opError) throw opError
    if (!operadores?.length) return jsonResponse(CREDENCIALES)

    const { data: perfiles, error: perfilError } = await admin
      .from('perfiles')
      .select('id')
      .in('operador_id', operadores.map(o => o.id))
    if (perfilError) throw perfilError

    // Normalmente hay una sola cuenta por RUT; si hubiera más, se prueba cada una.
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    for (const perfil of perfiles ?? []) {
      const { data: userData } = await admin.auth.admin.getUserById(perfil.id)
      const email = userData?.user?.email
      // Las cuentas con correo técnico ya las cubre el ingreso directo de la app.
      if (!email || email.endsWith(`@${DOMINIO_RUT}`)) continue

      const { data, error } = await anon.auth.signInWithPassword({ email, password })
      if (!error && data.session) {
        return jsonResponse({
          ok: true,
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        })
      }
    }
    return jsonResponse(CREDENCIALES)
  } catch (err) {
    console.error(err)
    return jsonResponse({ ok: false, error: 'servidor' }, 500)
  }
})
