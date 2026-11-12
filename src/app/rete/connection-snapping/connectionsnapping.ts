/**
 * Copyright 2025 "WilliamBagel" William Degele
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the “Software”), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom
 * the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.

 * THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
 * THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR
 * OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
 * ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
 * OTHER DEALINGS IN THE SOFTWARE.
*/

import { Position } from "rete-area-plugin/_types/types";
import { ConnectionPlugin, EventType } from "rete-connection-plugin";
import { ClassicScheme, SocketData } from "rete-connection-plugin/_types/types";
import { AreaExtra, Connection, OnshapeSocketData, Schemes } from "../types";
import { OnshapeNode } from "../nodes/onshapenode";
import { AreaPlugin } from "rete-area-plugin";
import { LiveDOMSocketPosition } from "./live-socket-position";
import { elementsFromPoint, findSocket, findSocketData, pseudoAnchoredSide, sameSocket } from "./utils";
import { NodeEditor } from "rete";

export class ConnectionSnappingPlugin<Schemes extends ClassicScheme, K> extends ConnectionPlugin<Schemes, K> {
    public active!: Connection<OnshapeNode, OnshapeNode> | null;
    public pointerSnapped: boolean = false;
    public snappedPointer: Position = { x: 0, y: 0 };
    public snappedType!: string;
    public socketPositionWatcher = new LiveDOMSocketPosition<Schemes, K>({
        offset: (position) => {
            return position;
        }
    });

    constructor() {
        super();
    }
    findSocketFromElement(element: HTMLElement): SocketData {
        const socketsCache = this["socketsCache"];
        return socketsCache.get(element);
    }
    async pick(event: PointerEvent, type: EventType) {
        // snap on pick
        const pointedElements = elementsFromPoint(event.clientX, event.clientY)
        const foundSocket = findSocket(this['socketsCache'], pointedElements);

        this.pointerSnapped = false;

        if (foundSocket != null) {
            const { socket, element } = foundSocket;
            let picked: SocketData
            if (this['currentFlow']) {
                picked = this['currentFlow'].getPickedSocket();
            }
            const connection = (this['editor'] as NodeEditor<Schemes>).getConnections()
                .find(item => (item.target === socket.nodeId && item.targetInput === socket.key) || (item.source === socket.nodeId && item.sourceOutput === socket.key))

            if ((connection == null) || (connection != null && socket.side === 'input')) {
                this.pointerSnapped = true;

                const area = this['areaPlugin'] as AreaPlugin<Schemes, AreaExtra>;

                const pos = await this.socketPositionWatcher.calculatePosition(socket.nodeId, socket.side, socket.key, socket.element);
                const nodeView = area.nodeViews.get(socket.nodeId);

                if (pos == null || nodeView == null) {
                    return;
                }

                this.snappedPointer.x = nodeView.position.x + pos.x;
                this.snappedPointer.y = nodeView.position.y + pos.y;

                const clientRect = element.getBoundingClientRect();
                const centerX = clientRect.x + clientRect.width / 2;
                const centerY = clientRect.y + clientRect.height / 2;
                event = new PointerEvent(event.type, {
                    ...event,
                    view: window,
                    bubbles: true,
                    cancelable: true,
                    clientX: centerX,
                    clientY: centerY,
                });
            }
        }
        super.pick(event, type);
    }
}

export function useConnectionSnapping(
    connection: ConnectionSnappingPlugin<Schemes, AreaExtra>,
    area: AreaPlugin<Schemes, AreaExtra>,
    onSnapRender: (payload: Schemes['Connection']) => void = () => { },
    mutateOnSnapMove: (payload: SocketData) => void = () => { }
) {
    connection.addPipe(async (context) => {
        const type = context.type;
        if (type === 'render') {
            const data = context.data as { payload: (Schemes['Connection'] & { isPseudo?: boolean }), start?: Position; end?: Position; element?: HTMLElement };
            const payload = data.payload;
            if (payload && payload.isPseudo && (data['start'] || data['end'])) {
                area.container?.classList.add('pseudo-connection-active');
                data.element?.classList?.add('connection-selected');
                const classAdd = 'connection-fixed-' + (payload['target'] === '' ? 'left' : 'right');
                const classRemove = 'connection-fixed-' + (payload['target'] === '' ? 'right' : 'left');
                data.element?.classList.remove(classRemove);
                data.element?.classList.add(classAdd);
                if (connection.pointerSnapped) {
                    data.element?.classList.add('connection-snapped');
                } else {
                    data.element?.classList.remove('connection-snapped');
                }
                // Anchor the picked-socket end fresh. The Vue preset would
                // otherwise read it from the socket-position watcher's cache,
                // which is captured at 'rendered' time -- before the initial
                // layout settles -- and stays stale (off by the area holder's
                // page offset) until the node is re-rendered or resized.
                // calculatePosition() recomputes from the live DOM (offset
                // chain, zoom/pan independent), so this stays exact at any
                // zoom and after any pan; pointermove re-emits render, so it
                // cannot go stale while the pseudo-connection is alive.
                const anchoredSide = pseudoAnchoredSide(payload);
                const anchoredNodeId = anchoredSide === 'start' ? payload.source : payload.target;
                const anchoredKey = anchoredSide === 'start' ? payload.sourceOutput : payload.targetInput;
                const anchoredSocketSide = anchoredSide === 'start' ? 'output' : 'input';
                const socketsCache = (connection as unknown as {
                    socketsCache: Map<Element, SocketData>;
                }).socketsCache;
                const anchoredSocket = anchoredNodeId
                    ? findSocketData(socketsCache, anchoredNodeId, anchoredSocketSide, anchoredKey)
                    : undefined;
                if (anchoredSocket) {
                    const pos = await connection.socketPositionWatcher.calculatePosition(
                        anchoredNodeId, anchoredSocketSide, anchoredKey, anchoredSocket.element);
                    const nodeView = area.nodeViews.get(anchoredNodeId);
                    if (pos && nodeView) {
                        data[anchoredSide] = {
                            x: nodeView.position.x + pos.x,
                            y: nodeView.position.y + pos.y
                        };
                    }
                }
                if (connection.pointerSnapped) {
                    const hangingSide = anchoredSide === 'start' ? 'end' : 'start';
                    const hangingPosition = data[hangingSide];
                    if (hangingPosition == null) {
                        return context;
                    }
                    hangingPosition.x = connection.snappedPointer.x;
                    hangingPosition.y = connection.snappedPointer.y;
                    onSnapRender(payload);
                }
                connection.active = payload;
            } else {
                area.container?.classList.remove('pseudo-connection-active');
                data.element?.classList.remove('connection-fixed-left');
                data.element?.classList.remove('connection-fixed-right');
                connection.active = null;
            }
        }
        if (type === 'pointermove') {
            // snap on drag
            if (connection.active == null) { return context; }
            connection.pointerSnapped = false;
            const event = context.data?.event as PointerEvent;
            if (event == null) { return context };

            const target = (event.target as HTMLElement) ?? null;
            let socketElement: HTMLElement
            if (target?.classList.contains('snap-target')) {
                socketElement = target.previousSibling as HTMLElement;
            } else if (target?.classList.contains('socket')) {
                socketElement = target;
            } else {
                return context;
            }
            if (socketElement == null || socketElement?.parentElement?.parentElement == null) { return context };
            const socket = connection.findSocketFromElement(socketElement.parentElement.parentElement);
            if (socket == null) { return context };

            let picked: SocketData
            if (connection['currentFlow']) {
                picked = connection['currentFlow'].getPickedSocket();
                if (picked.side === socket.side) { return context; }
            }

            const pos = await connection.socketPositionWatcher.calculatePosition(socket.nodeId, socket.side, socket.key, socket.element);
            const nodeView = area.nodeViews.get(socket.nodeId);
            if (pos == null || nodeView == null) {
                return context;
            }

            connection.snappedPointer.x = nodeView.position.x + pos.x;
            connection.snappedPointer.y = nodeView.position.y + pos.y;

            if (connection.active.source === socket.nodeId || connection.active.target === socket.nodeId) {
                return context;
            }

            connection.pointerSnapped = true;

            mutateOnSnapMove(socket);

        } else if (type === 'connectiondrop') {
            area.container?.classList.remove('pseudo-connection-active');
        }

        return context;
    });

    /**
     * Escape cancels a wire drag that is in flight. Without this the pseudo
     * connection lived until the pointer was released: the area container kept
     * `pseudo-connection-active` while the user had already abandoned the drag.
     * `drop()` routes through the flow's cancel path — it unmounts the pseudo
     * connection, clears the current flow and emits `connectiondrop` (handled
     * above), so the next pointerup is a no-op and the next drag starts clean.
     * The listener lives as long as the editor, which is one per document.
     */
    const onEscapeKeydown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || connection.active == null) return;
        event.preventDefault();
        connection.drop();
        connection.active = null;
        connection.pointerSnapped = false;
    };
    document.addEventListener('keydown', onEscapeKeydown);
}
