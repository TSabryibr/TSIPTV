/**
 * Spatial D-pad Focus Manager for 10-foot Samsung TV UI.
 */
export class FocusManager {
    constructor() {
        this.current = null;
        this.scopeStack = [];
    }

    pushScope(el) {
        this.scopeStack.push({ scope: el, prevFocus: this.current });
        this.focusFirst(el);
    }

    popScope() {
        const popped = this.scopeStack.pop();
        if (popped && popped.prevFocus && document.contains(popped.prevFocus)) {
            this.setFocus(popped.prevFocus);
        } else {
            this.focusFirst();
        }
    }

    clearScopes() {
        this.scopeStack = [];
    }

    getActiveScope() {
        for (let i = this.scopeStack.length - 1; i >= 0; i--) {
            if (document.contains(this.scopeStack[i].scope)) {
                return this.scopeStack[i].scope;
            }
            this.scopeStack.pop();
        }
        return document.getElementById("app") || document.body;
    }

    getFocusableElements(scope = this.getActiveScope()) {
        if (!scope) return [];
        const nodes = Array.from(scope.querySelectorAll("[data-focusable]"));
        return nodes.filter((el) => {
            if (el.disabled || el.getAttribute("aria-hidden") === "true") return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        });
    }

    setFocus(el) {
        if (!el || !document.contains(el)) return;
        if (this.current && this.current !== el) {
            this.current.classList.remove("is-focused");
        }
        if (document.activeElement && document.activeElement.tagName === "INPUT" && document.activeElement !== el) {
            document.activeElement.blur();
        }
        this.current = el;
        el.classList.add("is-focused");
        // Do not auto-focus <input> during D-pad navigation so Tizen IME doesn't pop up until Enter is pressed
        if (el.tagName !== "INPUT" && typeof el.focus === "function") {
            el.focus({ preventScroll: true });
        }
        el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }

    focusFirst(scope = this.getActiveScope()) {
        const list = this.getFocusableElements(scope);
        const preferred = list.find((el) => el.dataset.autofocus === "true") || list[0];
        if (preferred) {
            this.setFocus(preferred);
        } else {
            this.current = null;
        }
    }

    ensureFocus() {
        if (!this.current || !document.contains(this.current)) {
            this.focusFirst();
            return;
        }
        const rect = this.current.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
            this.focusFirst();
        }
    }

    move(direction) {
        this.ensureFocus();
        const scope = this.getActiveScope();
        const candidates = this.getFocusableElements(scope);
        if (candidates.length === 0) return false;
        if (!this.current) {
            this.setFocus(candidates[0]);
            return true;
        }

        const curRect = this.current.getBoundingClientRect();
        const curCx = curRect.left + curRect.width / 2;
        const curCy = curRect.top + curRect.height / 2;

        let best = null;
        let bestScore = Infinity;

        for (const el of candidates) {
            if (el === this.current) continue;
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;

            const dx = cx - curCx;
            const dy = cy - curCy;

            let primary = 0;
            let secondary = 0;

            if (direction === "left") {
                if (dx >= -4) continue;
                primary = -dx;
                secondary = Math.abs(dy);
            } else if (direction === "right") {
                if (dx <= 4) continue;
                primary = dx;
                secondary = Math.abs(dy);
            } else if (direction === "up") {
                if (dy >= -4) continue;
                primary = -dy;
                secondary = Math.abs(dx);
            } else if (direction === "down") {
                if (dy <= 4) continue;
                primary = dy;
                secondary = Math.abs(dx);
            }

            // Favor aligned elements in the direction of movement
            const score = primary + secondary * 2.2;
            if (score < bestScore) {
                bestScore = score;
                best = el;
            }
        }

        if (best) {
            this.setFocus(best);
            return true;
        }
        return false;
    }

    activate() {
        this.ensureFocus();
        if (!this.current) return;
        if (this.current.tagName === "INPUT") {
            this.current.focus();
            return;
        }
        this.current.click();
    }
}
