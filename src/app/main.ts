import './assets/main.css'

import { App } from './app'

// Wave 3a: boot status surface. Created immediately so a slow/failed
// startup is visible instead of a blank canvas; removed by
// App.startVueApp once the Vue app mounts. Unhandled startup errors
// rewrite it with the failure instead of leaving a blank page.
const bootStatus = document.createElement('div');
bootStatus.id = 'boot-status';
bootStatus.className = 'boot-status';
bootStatus.setAttribute('role', 'status');
bootStatus.textContent = 'Loading node editor…';
document.body.appendChild(bootStatus);
const showBootFailure = (message: string): void => {
    const el = document.getElementById('boot-status');
    if (el != null) {
        el.textContent = `Node editor failed to start: ${message}`;
        el.classList.add('boot-status--error');
    }
};
window.addEventListener('error', (event) => {
    if (document.getElementById('boot-status') != null) showBootFailure(event.message || 'unknown error');
});
window.addEventListener('unhandledrejection', (event) => {
    if (document.getElementById('boot-status') != null) {
        showBootFailure(event.reason instanceof Error ? event.reason.message : String(event.reason));
    }
});

const app = new App();

function start(): void {
    // ?dev=1: standalone dev mode in the deployed bundle (no Onshape
    // handshake; loads the dev sample graph). Lets the owner rebuild a
    // graph in a plain browser tab and send back its serialized graph +
    // Build log for debugging. The Onshape iframe URL never carries it.
    const devParam = new URLSearchParams(window.location.search).get('dev') === '1';
    if (process.env.NODE_ENV === 'development' || devParam) {
        console.log("Development mode; for UI only");

        app.initDev().then(() => {
            app.startVueApp(true);
        });

        return;
    }

    app.init();
}

// A cached/fast module can execute after the window `load` event has already
// fired (headless Chrome, warm cache), in which case assigning onload would
// never run and the app would render an empty page.
if (document.readyState === 'complete') start();
else window.addEventListener('load', start, { once: true });

/**
 * Startup steps:
 * 1. init app.ts
 *     - this loads Onshape CSS which is necessary for all other operations
 * 2. init vue app
 *     - the app.ts object is passed through this so that the nodes events
 *        can call functions like loading or saving a featurestudio
 *
 * 3. get user-app file
 *     - determine if user has any featurestudios in the active workspace
 * 
 * 4. search active document
 *     - attempt to locate featurestudios, and get the contents of them to check if they are node-editor generated
 *     - read the linked nodestore location, read permissions on the location
 *          - enter view or edit mode accordingly
 *          - view mode has banner to request edit access to nodestore location
 * 
 * 
 * 
 * New feature creation:
 *  - prompt user for embedded or external saving
 *      - embedded is save node-data inside active document
 *      - external is save node-data in a new document
 *      - either way, the generated featurescript will still live in the active document
 * 
 * 
 */