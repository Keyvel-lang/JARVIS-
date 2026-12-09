.
├── server.ts                  # Servidor Express (API y servidor de desarrollo)
├── index.html
├── vite.config.ts
├── metadata.json              # Nombre, descripción y permisos (micrófono, geolocalización)
├── public/                    # Iconos PWA, jarvis-sw-bridge.js y recursos
└── src/
    ├── App.tsx                # Interfaz principal
    ├── components/            # Modales y tarjetas (personas, manos libres,
    │                          #   hub de apps, memoria virtual, rastreador de
    │                          #   teléfono, baliza de localización, instalación)
    ├── constants/personas.ts  # Personas (asistentes) predefinidas
    ├── hooks/                 # useBackgroundWakeWord, usePWAInstall
    └── utils/                 # Motor offline, audio, GPS de alta precisión,
                               #   lanzador de apps nativas, inteligencia
                               #   telefónica, memoria virtual
