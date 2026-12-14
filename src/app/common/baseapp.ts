/**
 * Copyright (c) 2023 John Toebes
 *
 * Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice,
 *    this list of conditions and the following disclaimer.
 *
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the documentation
 *    and/or other materials provided with the distribution.
 *
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software
 *    without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS “AS IS” AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
 * IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT,
 * INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
 * BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 * LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE
 * OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE,
 * EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

'use strict';

import { createDocumentElement } from './htmldom';
import { ClientMessaging } from '../onshape-utils/clientmessaging';
import { onshapeConfig, OnshapeAPI } from './onshapeapi';

/**
 * BaseApp contains all the support routines that your application will need.
 * You should not need to make any changes in this file (except for potential bug fixes)
 * because everything you will want to override will be in app.ts (or other files you extend it with)
 */

export class BaseApp {
    public documentId = '';
    public workspaceId = '';
    public elementId = '';
    public server = 'https://cad.onshape.com';
    public myserver = ''; // Fill in with your server
    public myclient = ''; // Fill with client url
    public onshape!: OnshapeAPI;
    public clientMessaging!: ClientMessaging;

    public displayReady!: Promise<any>;

    /**
     * Replace the main app elements.  Note if there is no app div, the elements are appended to the main body so that they aren't lost
     * @param elem Element to replace
     */
    public setAppElements(elem: HTMLElement): void {
        let appelement = document.getElementById('app');
        if (appelement !== null) {
            appelement.innerHTML = '';
        } else {
            appelement = document.body;
        }
        appelement.append(elem);
    }
    /**
     * Create the initial page showing that we are initializing
     */
    public showInitializing() {
        const container = createDocumentElement('div', {
            style: `width:100%;height:${document.documentElement.clientHeight}px;display:flex;justify-content:center;align-content:center;align-items:center;`,
        });
        const style = createDocumentElement('style');
        style.innerHTML = `
        @keyframes osSpinnerSpinning {
          0% {
            -webkit-transform: rotate(0deg);
            transform: rotate(0deg);
          }
          100% {
            -webkit-transform: rotate(1turn);
            transform: rotate(1turn);
          }
        }`;
        const spinner = createDocumentElement('div', {
            class: 'thumbnail-spinner os-spinner-medium os-spinner-spinning',
            style: `-webkit-animation:osSpinnerSpinning 1.1s linear infinite;animation:
             osSpinnerSpinning 1.1s linear infinite;border: 1.1em solid var(--hairline);
             border-left-color: var(--accent-steel);border-radius: 50%;height: 10em;
             -webkit-transform:translateZ(0);transform: translateZ(0);width: 10em;font-size: 3px;`,
        });
        container.appendChild(style);
        container.appendChild(spinner);
        this.setAppElements(container);
    }

    /**
     * Initialize the app because we have gotten permission from Onshape to access content
     * @param access_token Access token returned by Onshape
     * @param refresh_token Refresh token needed if the Access Token has to be refreshed
     * @param expires Time when the token expires and needs to be updated
     */
    public initApp() {
        this.clientMessaging = new ClientMessaging(this.documentId, this.workspaceId, this.elementId);
        this.start();
    }

    /**
     * Init the application in development mode so it will only do UI rendering and handling
     */
    public initDev(): Promise<void> {
        return new Promise((resolve, reject) => {
            const headElement = document.getElementsByTagName('head')[0];

            const promises = [];

            /**
             * Load onshape css for ui to render properly
             */
            for (let cssPath of ['onshape-design-tokens.min', 'vendor-bundle', 'woolsthorpe']) {
                const cssLink = createDocumentElement('link', {
                    href: `./onshape/${cssPath}.css`,
                    rel: 'stylesheet',
                    type: 'text/css'//cssPath !== 'onshape-design-tokens.min' ? 'text/css' : '',
                });

                headElement.appendChild(cssLink);

                promises.push(new Promise<void>((resolve) => {
                    let settled = false;
                    const done = () => {
                        if (settled) return;
                        settled = true;
                        resolve();
                    };
                    cssLink.onload = done;
                    cssLink.onerror = done;
                    // A warm HTTP cache can dispatch `load` before this handler
                    // is attached, and a 404 must not leave the dev app blank.
                    // The dev-only CSS is cosmetic, so never block mount on it.
                    setTimeout(done, 2000);
                }));
            }

            Promise.all(promises).then(() => {
                resolve();
            })
        });
    }


    /**
     * Get the contents of a file from Onshape
     * @param url URL of file to get from onshape
     * @returns Contents of the file
     */
    public getOnshapeFile(url: string): Promise<string> {
        return new Promise<string>((resolve, reject) => {
            let xhr = new XMLHttpRequest();
            let uri = `${this.myserver}/getfile?url=${url}`;
            xhr.open('GET', uri, true);

            xhr.onreadystatechange = function () {
                if (xhr.readyState === 4) {
                    if (xhr.status === 200) {
                        resolve(xhr.responseText);
                    } else {
                        reject(xhr.responseText);
                    }
                }
            };
            xhr.send();
        });
    }
    /**
     * Patch in the CSS used by Onshape to our document so that we get the same styles
     * @param url URL of Onshape document to extract style sheets from
     * @returns
     */
    /** Locally bundled Onshape CSS copies (same files initDev links):
     *  fallback when scraping the live document page fails, so the app
     *  never mounts unstyled (massive icons / wrong fonts). */
    private insertLocalOnshapeCSS(headElement: HTMLElement): void {
        for (const file of ['onshape-design-tokens.min.css', 'vendor-bundle.css', 'woolsthorpe.css']) {
            headElement.appendChild(createDocumentElement('link', {
                href: `${this.myclient}/onshape/${file}`,
                rel: 'stylesheet',
                type: 'text/css',
            }));
        }
    }

    public insertOnshapeCSS(url: string): Promise<boolean> {
        return new Promise<boolean>((resolve) => {
            // Never hang startup on CSS scraping: any failure resolves
            // false and the app mounts unstyled rather than never.
            const settleTimeout = setTimeout(() => resolve(false), 15_000);
            const settle = (v: boolean) => { clearTimeout(settleTimeout); resolve(v); };
            // Scrape the DOCUMENT page, not the referrer: after the OAuth
            // bounce the referrer is oauth.onshape.com, which the getfile
            // allowlist (cad.onshape.com only) 403s — mounting unstyled.
            const docUrl = this.documentId !== ''
                ? `${this.server}/documents/${this.documentId}/w/${this.workspaceId}/e/${this.elementId}`
                : url;
            this.getOnshapeFile(docUrl)
                .catch((): string | undefined => undefined)
                .then((html) => html ?? this.getOnshapeFile(url))
                .catch((): string | undefined => undefined)
                .then((html) => {
                if (html === undefined) {
                    const headElement = document.getElementsByTagName('head')[0];
                    if (headElement) this.insertLocalOnshapeCSS(headElement);
                    settle(true);
                    return;
                }
                // Extract all the <link html elements from the file.
                const re = new RegExp(/<link[^>]*>/g);
                const found = html.match(re);
                // Find the head element of the iframe so that we know where to patch in the stylesheets
                let headElement = document.getElementsByTagName('head')[0];
                if (headElement !== null && headElement !== undefined) {
                    const baseRef = createDocumentElement('base', {
                        href: this.myserver,
                    });
                    headElement.appendChild(baseRef);
                    if (found) {
                        const cssPromises: Promise<void>[] = [];
                        found.forEach((item) => {
                            // The Links will be of the following form.  Note that
                            // we only want the stylesheet ones.  We can ignore the others
                            // <link rel="shortcut icon" href="/favicon.png">
                            // <link href="/js/vendor-bundle.372f38798a62e5110c68.css" rel="stylesheet">
                            // <link href="/css/woolsthorpe.17479501f16d0d4ce613.css" rel="stylesheet">
                            if (item.match(/rel *= *['"]stylesheet["']/) !== null) {
                                // Get the href portion of it.  Note that
                                // match returns us both the full match (element 0)
                                // and the exact match (element 1)
                                const hrefRegex = /href=["']([^'"]+)/;
                                const css = item.match(hrefRegex);
                                // Did we get a match at all?
                                if (css !== null && css.length > 1) {
                                    // We did.  Create a link element in the DOM

                                    if (!item.includes("woolsthorpe")) {
                                        // It is a normal css file so create a link element in the DOM
                                        var cssLink = createDocumentElement('link', {
                                            href: `${this.myserver}/getfile?url=${this.server + css[1]
                                                }`,
                                            rel: 'stylesheet',
                                            type: 'text/css',
                                        });

                                        // Insert the element into the head of the IFrame
                                        headElement.appendChild(cssLink);

                                        cssPromises.push(
                                            new Promise((resolve) => {
                                                // CSS is cosmetic: settle on error too, or a
                                                // failed stylesheet (e.g. getfile 403) hangs
                                                // startup forever (live wedge 2026-12-13).
                                                cssLink.onload = () => resolve();
                                                cssLink.onerror = () => resolve();
                                            })
                                        );
                                    } else {
                                        // If it is the woolsthorpe general css file, fetch the css as text, the replace font references to
                                        // Try to load fonts from client source instead of from Onshape
                                        cssPromises.push(new Promise((resolve) => {
                                            this.getOnshapeFile(`${this.server + css[1]}`).catch((): string | undefined => { resolve(); return undefined; }).then((css) => {
                                                if (css === undefined) return;

                                                // Replace relative references in url() css function
                                                // But include original path as fallback
                                                const relativePathRegex = /url\([.\/]*([\w\/\-\.\?#]*)\) (format\([\w\"]*\))/gm
                                                const replaceString = `url(${this.myclient}/$1) $2, $&`
                                                css = css.replaceAll(relativePathRegex, replaceString);

                                                const cssLink = createDocumentElement('style');

                                                cssLink.innerHTML = css;

                                                // Insert the element into the head of the IFrame
                                                headElement.appendChild(cssLink);

                                                // <style> onload is unreliable; the content
                                                // applies synchronously on append, so settle now.
                                                resolve();
                                            });
                                        }));
                                    }
                                }
                            }
                        });
                        Promise.all(cssPromises).then(() => settle(true)).catch(() => settle(false));
                    } else {
                        this.insertLocalOnshapeCSS(headElement);
                        settle(true);
                    }
                }
            });
        });
    }

    // /**
    // * Doesn't work because cannot get session info
    //  * Fixes onshape userId and adds freeUser boolean
    //  * @returns
    //  */
    // public patchOnshapeConfig(): Promise<void>{
    //   return new Promise((resolve,reject)=>{
    //     this.onshape.userApi.sessionInfo({}).then((res) => {
    //       if(res === undefined || res === null || (res && res.id === undefined))reject("Cannot get session info");
    //       this.onshape.userId = res.id;
    //       if(res.planGroup === "Free")this.onshape.freeUser = true;
    //       resolve();
    //     })
    //   })
    // }
    /**

    /**
     * The main entry point for an app
     */
    public start(): void { }
    /**
     * This is called when there is a problem in the application that can't be recovered from
     * @param reason Initialization failure reason
     */
    public failApp(reason: string): void {
        console.warn(reason);
        var div = document.createElement('div');
        var h2 = document.createElement('h2');
        h2.innerHTML = 'Unable to Start Application';
        var p = document.createElement('p');
        p.innerText = reason;
        div.append(h2);
        div.appendChild(p);
        this.setAppElements(div);
        console.group('App failed: ' + reason);
        console.trace();
        console.groupEnd();
    }
    /**
     * The main initialization routine.  This is invoked once the web page is initially loaded
     */
    public init(): void {
        let config: onshapeConfig = { myserver: this.myserver, myclient: this.myclient };

        // Parse query parameters
        let queryParameters = decodeURIComponent(window.location.search.substring(1));
        let qp = document.getElementById('qp');
        if (qp !== null) {
            qp.innerHTML = queryParameters;
        }
        let queryParametersArray = queryParameters.split('&');
        for (var i = 0; i < queryParametersArray.length; i++) {
            let idx = queryParametersArray[i].indexOf('=');
            let parm = queryParametersArray[i].substring(0, idx);
            let val = queryParametersArray[i].substring(idx + 1);
            config[parm] = val;
        }
        // Figure out where Onshape was loaded from
        const redirectURL =
            config['redirectOnshapeUri'] == '' ? undefined : config['redirectOnshapeUri'];
        if (redirectURL !== undefined) {
            window.location = redirectURL;
            return;
        }
        this.showInitializing();
        const url =
            window.location != window.parent.location
                ? document.referrer
                : document.location.href;

        // Cache the ids first: insertOnshapeCSS builds the document URL
        // from them (the OAuth-bounce referrer is not scrapeable).
        this.documentId = config.documentId;
        this.elementId = config.elementId;
        this.workspaceId = config.workspaceId;

        const promises: Promise<any>[] = [];

        // Use that URL to scrape out the CSS and patch our Iframe to use the same CSS
        promises.push(this.insertOnshapeCSS(url));

        //
        // Initialize the Onshape APIs
        //
        this.onshape = new OnshapeAPI(config);

        //
        promises.push(this.onshape.init())

        Promise.all(promises).then(() => {
            this.initApp();
        }).catch((reason: unknown) => {
            // Fail loud: a rejected auth/CSS step previously left the
            // initializing spinner up forever with no explanation.
            this.failApp(`Startup failed: ${reason instanceof Error ? reason.message : String(reason)}`);
        });
    }
}