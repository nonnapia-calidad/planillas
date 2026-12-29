/**
 * AJUSTES GENERALES DEL SERVIDOR
 * Este es el único archivo que normalmente hace falta tocar a mano.
 * Después de cambiar algo acá hay que volver a subir el script (ver instructivo).
 */
var AJUSTES = {
  // Nombre de la app (se usa en el nombre del Google Sheet y en los emails de alerta).
  APP_NOMBRE: 'Planillas Nonna Pía',

  // "ID de cliente" de Google (se crea en Google Cloud). Es público: no es una contraseña.
  GOOGLE_CLIENT_ID: '720006787093-sqkt97dma5g0qt97ds6b3s9b1m3udf63.apps.googleusercontent.com',

  // Cuánto dura conectada una tablet de sector antes de pedir de nuevo la cuenta de Google.
  DIAS_SESION_TABLET: 30,
  // Cuánto dura conectado un administrador (PC o celular).
  HORAS_SESION_ADMIN: 12,
  // Minutos sin actividad después de los cuales el operario tiene que volver a poner su PIN.
  MINUTOS_OPERARIO: 30,

  // Protección del PIN: intentos fallidos permitidos y minutos de bloqueo.
  INTENTOS_PIN: 5,
  MINUTOS_BLOQUEO: 15,

  // Días que se guardan las fotos de los registros; las marcadas "Conservar" no se borran nunca.
  DIAS_FOTOS: 30,

  // Minutos que el servidor recuerda la configuración para responder más rápido.
  MINUTOS_CACHE_CONFIG: 10
};
