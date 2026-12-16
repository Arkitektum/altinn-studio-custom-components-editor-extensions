// Editor tabs and the copy button. Without this script every editor's panel shows, one after the other.
document.documentElement.classList.add("js");

document.addEventListener("DOMContentLoaded", () => {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    const panels = tabs.map((tab) => document.getElementById(tab.getAttribute("aria-controls")));

    function select(index, focus) {
        tabs.forEach((tab, i) => {
            const selected = i === index;
            tab.setAttribute("aria-selected", String(selected));
            tab.tabIndex = selected ? 0 : -1;
            panels[i].hidden = !selected;
        });
        if (focus) {
            tabs[index].focus();
        }
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => {
            select(index, false);
            history.replaceState(null, "", `#${panels[index].id}`);
        });
        tab.addEventListener("keydown", (event) => {
            const moves = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
            if (event.key in moves) {
                event.preventDefault();
                select((moves[event.key] + tabs.length) % tabs.length, true);
            }
        });
    });

    // A link to #rider or #visualstudio opens that editor's tab.
    const fromHash = panels.findIndex((panel) => `#${panel.id}` === location.hash);
    select(fromHash === -1 ? 0 : fromHash, false);
    if (fromHash !== -1) {
        document.getElementById("install").scrollIntoView();
    }

    document.querySelectorAll("[data-copy]").forEach((button) => {
        button.addEventListener("click", async () => {
            const text = document.getElementById(button.dataset.copy).textContent.trim();
            try {
                await navigator.clipboard.writeText(text);
                button.textContent = "Copied";
            } catch {
                button.textContent = "Select and copy the URL";
            }
            setTimeout(() => (button.textContent = "Copy URL"), 2500);
        });
    });
});
