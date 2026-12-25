export class FlownetContentParent extends JSWindowActorParent {
  receiveMessage(message) {
    try {
      const browser = this.browsingContext?.top?.embedderElement;
      if (!browser) return null;
      const id = browser.getAttribute("data-flownet-frame-id");
      if (!id) return null;
      const win = browser.ownerGlobal || browser.ownerDocument?.defaultView;
      if (!win) return null;

      const isPrivateFrame = browser.getAttribute("data-flownet-private") === "true";

      if (message.name === "Flownet:RequestCredentials") {
        if (isPrivateFrame) return [];
        const host = message.data?.host || "";
        try {
          if (typeof win.__flownetGetCredentialsForHost === "function") {
            return win.__flownetGetCredentialsForHost(host) || [];
          }
        } catch (_) {}
        return [];
      }

      let eventName = null;
      let payload = null;

      switch (message.name) {
        case "Flownet:Hello":
          eventName = "flownet-actor-hello";
          payload = { id, url: message.data?.url || "" };
          break;
        case "Flownet:SpawnChild":
          eventName = "spawn-child-frame";
          payload = { parentId: id, url: message.data?.url || "" };
          break;
        case "Flownet:DoubleRightClick":
          eventName = "frame-dbl-right-click";
          payload = { id };
          break;
        case "Flownet:Shortcut":
          eventName = "frame-shortcut";
          payload = { id, shortcut: message.data?.shortcut || "" };
          break;
        case "Flownet:ContextMenu":
          eventName = "frame-context-menu";
          payload = {
            id,
            screenX: message.data?.screenX || 0,
            screenY: message.data?.screenY || 0,
            linkUrl: message.data?.linkUrl || "",
            linkText: message.data?.linkText || "",
            imageUrl: message.data?.imageUrl || "",
            selectionText: message.data?.selectionText || "",
            isEditable: Boolean(message.data?.isEditable),
            inFrame: Boolean(message.data?.inFrame),
            frameUrl: message.data?.frameUrl || "",
            pageUrl: message.data?.pageUrl || "",
            docLang: message.data?.docLang || "",
          };
          break;
        case "Flownet:DismissContextMenu":
          eventName = "dismiss-context-menu";
          payload = { id };
          break;
        case "Flownet:FrameFocused":
          eventName = "frame-focused";
          payload = { id };
          break;
        case "Flownet:FrameNav":
          eventName = "frame-nav";
          payload = { id, action: message.data?.action || "" };
          break;
        case "Flownet:MouseButton":
          eventName = "frame-mouse-button";
          payload = {
            id,
            button: message.data?.button,
            ctrlKey: Boolean(message.data?.ctrlKey),
            shiftKey: Boolean(message.data?.shiftKey),
            altKey: Boolean(message.data?.altKey),
            metaKey: Boolean(message.data?.metaKey),
          };
          break;
        case "Flownet:CanvasZoom":
          if (message.data?.firstScroll) {
            try {
              const topActor = this.browsingContext?.top?.currentWindowGlobal?.getActor?.("FlownetContent");
              if (topActor && topActor !== this) {
                topActor.sendAsyncMessage?.("Flownet:CancelMmb", {});
              }
            } catch (_) {}
          }
          eventName = "frame-canvas-zoom";
          payload = {
            id,
            deltaY: Number(message.data?.deltaY) || 0,
            deltaMode: Number(message.data?.deltaMode) || 0,
            screenX: Number(message.data?.screenX) || 0,
            screenY: Number(message.data?.screenY) || 0,
          };
          break;
        case "Flownet:ImageDragStart":
          eventName = "image-drag-start";
          payload = {
            parentId: id,
            imageUrl: message.data?.imageUrl || "",
            alt: message.data?.alt || "",
          };
          break;
        case "Flownet:LinkDragStart":
          eventName = "link-drag-start";
          payload = {
            parentId: id,
            url: message.data?.url || "",
            title: message.data?.title || "",
          };
          break;
        case "Flownet:CredentialDetected":
          if (isPrivateFrame) return null;
          eventName = "credential-detected";
          payload = message.data;
          break;
      }

      if (eventName) {
        win.dispatchEvent(
          new win.CustomEvent("flownet-actor-event", {
            detail: { event: eventName, payload },
          })
        );
      }
    } catch (e) {
      dump("[FlownetContentParent] error: " + e + "\n");
    }
  }
}
