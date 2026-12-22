### Uso de IA generativa

**Herramienta y modelo utilizado**: Claude Opus 5.6

---

### Prompts

#### Prompt 1:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"¿Cómo funciona OpenID Connect y qué diferencia hay entre un ID token y un access token? Quiero validar en el backend el token que me pasa la web o la app."*
- **Respuesta de la IA**:
  Que el ID token es para saber quién es el usuario y solo lo usa el cliente, mientras que el access token es el que se presenta ante la API. El backend debe comprobar firma, emisor, audiencia y caducidad, y no fiarse de los datos sin verificar. También avisó de que un token de otro realm o de otra aplicación no vale.
- **Incoherencias detectadas**:
  Al principio propuso validar el ID token o llamar a userinfo en cada petición. Ninguna de las dos cosas sirve aquí: el cliente envía el access token y userinfo añadiría una llamada extra por cada login.
- **Solución / Adaptación manual**:
  Se validó el access token de Keycloak y se rechazaron los tokens sin `email_verified`. Se añadió una prueba con un token de otro realm y otra con la firma cambiada para comprobar que se responde 401.

---

#### Prompt 2:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"¿Cómo verifico en Node la firma RS256 de un JWT con las claves públicas de Keycloak sin descargarlas en cada petición? ¿Qué es el kid?"*
- **Respuesta de la IA**:
  Que Keycloak publica sus claves públicas en `<issuer>/protocol/openid-connect/certs` y que el `kid` de la cabecera indica cuál se ha usado para firmar. Se descargan una vez y se guardan en caché; si llega un `kid` desconocido se vuelven a pedir, con un mínimo de tiempo entre descargas para que no puedan llenar el servidor de peticiones.
- **Incoherencias detectadas**:
  La primera idea era usar `jsonwebtoken` con un secreto compartido. Keycloak firma con clave asimétrica y el backend no tiene ninguna clave privada. Además, si Keycloak no responde no es un token inválido: es un 503, no un 401.
- **Solución / Adaptación manual**:
  Se montó la verificación con `jose`, caché de claves por `kid` y un error propio `KeycloakUnavailableError` que el controlador convierte en 503. Se ignoraron las claves que Keycloak publica para cifrar, que no sirven para verificar firmas.

---

#### Prompt 3:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"¿Cómo se levanta Keycloak en local con Docker Compose y se importa un realm con clientes públicos para la web y la app? ¿Cómo se añaden Google y GitHub como proveedores?"*
- **Respuesta de la IA**:
  Que se puede usar la imagen oficial con `start-dev --import-realm` y montar el JSON del realm como volumen. Para la web y la app los clientes tienen que ser públicos, con Authorization Code y PKCE, sin `clientSecret`. Los proveedores de identidad se configuran dentro del realm, con sus client IDs y secretos, y las URLs de vuelta se ponen en los redirect URIs.
- **Incoherencias detectadas**:
  El primer ejemplo metía un secreto de cliente en el realm y otro en el README de Google. En una SPA y una app móvil el secreto no se puede guardar; además el repo es público y los secretos no deben estar en ningún archivo versionado.
- **Solución / Adaptación manual**:
  Se creó `keycloak/docker-compose.yml` con `start-dev --import-realm` y `keycloak/spotter-realm.json` con clientes públicos, roles `ADMIN` y `USER`, un usuario de prueba y redirect URIs para web y app. Los secretos de Google y GitHub quedan solo en la consola de Keycloak.

---

#### Prompt 4:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"¿Cómo compruebo en los tests que el backend rechaza tokens caducados, de otro realm o con el email sin verificar sin tener Keycloak levantado?"*
- **Respuesta de la IA**:
  Que se puede generar un par de claves RSA dentro del test y levantar un servidor HTTP pequeño que publique el JWKS en la URL que use `KEYCLOAK_URL`. Así los tokens se firman de verdad y se prueba también la descarga de claves, no solo una función simulada.
- **Incoherencias detectadas**:
  Lo más cómodo era sustituir `verifyKeycloakToken` por un mock. Así no se probaba ni la firma ni la caducidad ni el `kid`; solo el controlador.
- **Solución / Adaptación manual**:
  Se hizo un servidor JWKS de prueba en `test/keycloak-login.test.ts`. Cubre login correcto, creación del usuario, rol ADMIN, email sin verificar, token caducado, audiencia incorrecta, firma inválida y Keycloak caído. Los 8 tests pasan sin contenedores.

---

#### Prompt 5:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"Si es la primera vez que un usuario entra con Keycloak, ¿creo su cuenta directamente? ¿Cómo sincronizo el rol con Keycloak sin dejar que un email sin verificar acabe de ADMIN?"*
- **Respuesta de la IA**:
  Que se busque por email y, si no existe, se cree con una contraseña aleatoria. El rol de Spotter debe salir del token: `ADMIN` si trae el rol del realm y `USER` si no. Si una cuenta ya existente no tenía el email verificado, conviene cambiarle la contraseña antes de darle permisos y cerrar sus sesiones al cambiar de rol, porque el rol viaja dentro del token.
- **Incoherencias detectadas**:
  La primera versión cambiaba el rol pero no revocaba las sesiones, así que un token antiguo de `ADMIN` seguía valiendo hasta caducar. Tampoco comprobaba si la cuenta ya existía con el email sin verificar.
- **Solución / Adaptación manual**:
  Se replicó el comportamiento de Google para el alta, se revisa `email_verified`, se cambia la contraseña si la cuenta no estaba verificada y se invalidan las sesiones cuando cambia el rol. Se añadieron pruebas para esos casos.

---
