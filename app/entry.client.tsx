/**
 * Client-side hydration entry point.
 * React Router 7 framework mode uses this to take over from the server-rendered HTML.
 * The `HydratedRouter` attaches to the server-rendered DOM (no flash, no layout shift).
 */
import { startTransition, StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { HydratedRouter } from 'react-router/dom';

startTransition(() => {
    hydrateRoot(
        document,
        <StrictMode>
            <HydratedRouter />
        </StrictMode>,
    );
});
