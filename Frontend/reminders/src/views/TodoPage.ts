import m from "mithril";
import TodoSectionWrapper from "./TodoSectionWrapper";
import TodoSection from "./TodoSection";
import TodoList from "./TodoList";
import RepeatList from "./RepeatList";

import { store, dueTodos, deadlineTodos, otherTodos, completedTodos,
         upcomingTodos, repeatIds, pendingUndo } from "../models/store";
import { addShortcut, createShortcutContext, popShortcutContext } from "../models/actions";
import { logout } from "../models/auth";
import { undo, dismissUndo } from "../models/ui";
import { CLOUD_SVG, MENU_SVG } from "./Icons";

const UNDO_SHOW_TIME = 10*1000; // 10 seconds
const SYNC_DISPLAY_TIME = 10*1000; // 10 seconds
const COMPLETED_PAGE_SIZE = 100;
// the browser owns edge swipes (back gesture), so item swipe-to-done must
// not start there; the old swipe-from-edge-to-open-menu gesture is gone
// for the same reason (mobile navigation is the bottom nav bar now)
export const MENU_SWIPE_OUT_MARGIN = 50;
const MENU_SWIPE_IN_EXTRA_MARGIN = 50;
const MENU_SWIPE_IN_DISTANCE = 60;

interface Attrs {
    modal: m.Vnode | undefined;
}

const TodoPage = (): m.Component<Attrs> => {
    let showMenu = false;
    let desktopLayout = false;
    const desktopQuery = window.matchMedia("only screen and (min-width: 900px)");
    // move this to global state if we want to use it anywhere else

    let oldContext: null | string = null;
    let completedShown = COMPLETED_PAGE_SIZE;

    function contextClass(context: string) {
        switch (context) {
            case "upcoming":
                return "upcoming";
            case "repeating":
                return "repeating";
            case "completed":
                return "completed";
            default:
                return "normal";
        }
    }

    // on the Repeating page the + adds a schedule rather than a todo
    function createRoute(context: string) {
        return context === "repeating" ? { c: context, r: "" } : { c: context, e: "" };
    }

    function doShowMenu(show: boolean) {
        if (show) {
            showMenu = true;
            if (!desktopLayout) {
                window.scrollTo({ top: 0, behavior: "smooth"});
            }
        } else {
            showMenu = false;
        }
    }

    function desktopQueryHandle(q: MediaQueryListEvent | MediaQueryList) {
        if (q.matches) {
            desktopLayout = true;
            doShowMenu(true);
        } else {
            desktopLayout = false;
            doShowMenu(false);
        }
        m.redraw();
    }

    function getREM() {
        const s = getComputedStyle(document.documentElement).fontSize;
        return s ? parseFloat(s) : 16;
    }

    let swipingMenuIn = false;
    let swipingMenuInTime = 0;
    let startX = 0;

    function speedBonus(speed: number) {
        return Math.max(0, Math.min(1, speed-1));
    }

    function slowPenalty(time: number) {
        return Math.max(-1, Math.min(0, -(time-300.0)/700.0));
    }

    function menuTouchStart(e: TouchEvent) {
        if (e.changedTouches.length === 1) {
            const touch = e.changedTouches[0];
            startX = touch.pageX;
            /* In mobile, happy with any swipes, but on desktop only want swipes starting
               on the menu to close it */
            if (!desktopLayout || touch.pageX < 14*getREM() + MENU_SWIPE_IN_EXTRA_MARGIN) {
                swipingMenuIn = true;
                swipingMenuInTime = e.timeStamp;
            }
        }
    }

    function menuTouchMove(e: TouchEvent) {
        if (e.changedTouches.length === 1) {
            const touch = e.changedTouches[0];
            const diff = touch.pageX - startX;

            const timeIn = e.timeStamp - swipingMenuInTime;
            const speedIn = -diff / timeIn;
            const multiplierIn = 1 + speedBonus(speedIn) + slowPenalty(timeIn);
            if (swipingMenuIn && multiplierIn*diff < -MENU_SWIPE_IN_DISTANCE) {
                doShowMenu(false);
                m.redraw();
            }
        }
    }

    function menuTouchEnd() {
        swipingMenuIn = false;
    }

    return {
        oninit() {
            store.dispatch(createShortcutContext());
            store.dispatch(addShortcut("Enter 000", {
                callback: () => {
                    m.route.set("/", createRoute(m.route.param("c")));
                },
                anywhere: false,
                preventDefault: true,
            }));
            desktopQueryHandle(desktopQuery);
            desktopQuery.addListener(desktopQueryHandle);

            window.addEventListener("touchstart", menuTouchStart, { passive: true });
            window.addEventListener("touchmove", menuTouchMove, { passive: true });
            window.addEventListener("touchend", menuTouchEnd, { passive: true });

            oldContext = null; // ensure contextChanged=true on first draw
        },

        onremove() {
            store.dispatch(popShortcutContext());
            desktopQuery.removeListener(desktopQueryHandle);
            window.removeEventListener("touchstart", menuTouchStart, { passive: true } as EventListenerOptions);
            window.removeEventListener("touchmove", menuTouchMove, { passive: true } as EventListenerOptions);
            window.removeEventListener("touchend", menuTouchEnd, { passive: true } as EventListenerOptions);
        },

        view(vnode) {
            const undoAction = pendingUndo();
            let showUndo = false;
            if (undoAction && (Date.now() - undoAction.time.getTime()) < UNDO_SHOW_TIME) {
                showUndo = true;
            }
            let showSynced = false;
            const state = store.getState();
            if (state.syncActions.length === 0 &&
                state.onlineAsOf &&
                Date.now() - state.onlineAsOf.getTime() < SYNC_DISPLAY_TIME &&
                navigator.onLine !== false) {
                showSynced = true;
            }

            // only animate todo section enter if not just switched context
            const context = m.route.param("c");
            const contextChanged = context !== oldContext;
            oldContext = context;
            let todoSections: Array<m.Vnode<any, any> | undefined> = [];
            function section(ids: string[], title: string, desktopAnimateHorizontal: boolean,
                             desktopPad: boolean, animateItems: boolean = true) {
                return ids.length > 0 ?
                    m(TodoSection, { title,
                                     key: title,
                                     animateEnter: !contextChanged,
                                     desktopAnimateHorizontal,
                                     desktopPad,
                                   }, m(TodoList, { todoIds: ids, animateItems })) :
                    undefined;
            }
            switch (context) {
                case "upcoming": {
                    const upcoming = upcomingTodos();
                    todoSections = [
                        section(upcoming, "UPCOMING", false, true),
                    ];
                    break;
                }
                case "repeating": {
                    const repeats = repeatIds();
                    todoSections = [
                        m(TodoSection, { title: "REPEATING",
                                         key: "REPEATING",
                                         animateEnter: !contextChanged,
                                         desktopAnimateHorizontal: false,
                                         desktopPad: true,
                                       },
                          repeats.length > 0 ?
                              m(RepeatList, { repeatIds: repeats }) :
                              // the only page that can be legitimately empty
                              // for a well-used account, so say so rather
                              // than showing a blank column
                              m("p.empty-note",
                                "Nothing repeats yet. Add a schedule and its " +
                                "reminders will appear in the list as they fall due.")),
                    ];
                    break;
                }
                case "completed": {
                    if (contextChanged) {
                        completedShown = COMPLETED_PAGE_SIZE;
                    }
                    const completed = completedTodos();
                    // only render the most recent completedShown todos: the
                    // full list can be thousands of items
                    const shownIds = completed.slice(0, completedShown);
                    const completedRemaining = Math.max(0, completed.length - completedShown);
                    todoSections = [
                        shownIds.length > 0 ?
                            m(TodoSection, { title: "COMPLETED",
                                             key: "COMPLETED",
                                             animateEnter: !contextChanged,
                                             desktopAnimateHorizontal: false,
                                             desktopPad: true,
                                           }, [
                                m(TodoList, { todoIds: shownIds, animateItems: false }),
                                // inside the section so it sits below the
                                // list on desktop (todo-container is a row)
                                completedRemaining > 0 ?
                                    m("button.text-button.show-more-button", {
                                        onclick: () => { completedShown += COMPLETED_PAGE_SIZE; },
                                    }, `Show ${Math.min(COMPLETED_PAGE_SIZE, completedRemaining)} more ` +
                                       `(${completedRemaining} remaining)`) :
                                    undefined,
                            ]) :
                            undefined,
                    ];
                    break;
                }
                default: {
                    const due = dueTodos();
                    const deadline = deadlineTodos();
                    const other = otherTodos();
                    let wrapper;
                    if (due.length + deadline.length > 0) {
                        let wrappedSections = [
                            section(due, "DUE", false, false),
                            section(deadline, "DEADLINES", false, false),
                        ];
                        wrappedSections = wrappedSections.filter((s) => s !== undefined);
                        wrapper = m(TodoSectionWrapper, { key: "wrapper",
                                                          animate_enter: !contextChanged,
                                                        }, wrappedSections);
                    }
                    todoSections = [
                        wrapper,
                        section(other, "TASKS", wrapper ? true : false, true),
                    ];
                    break;
                }
            }
            todoSections = todoSections.filter((s) => s !== undefined);

            const modal = vnode.attrs.modal;

            const header =
                m("header.header", { class: contextClass(context) }, [
                    m("div.header-first", [
                        m("button.menu-icon", {
                            "aria-label": "Menu",
                            onclick: () => { doShowMenu(!showMenu); },
                        }, m.trust(MENU_SVG)),
                    ]),
                    m("div.header-last", [
                        m("div.cloud", { class: showSynced ? undefined : "cloud-hidden" }, m.trust(CLOUD_SVG)),
                    ]),
                ]);

            const loginDetails = store.getState().loginDetails;
            let username = "";
            if (loginDetails) {
                username = loginDetails.username;
            }
            const navItems: Array<[string, string, boolean]> = [
                ["Reminders", "", context !== "upcoming" && context !== "completed"
                    && context !== "repeating"],
                ["Upcoming", "upcoming", context === "upcoming"],
                ["Repeating", "repeating", context === "repeating"],
                ["Completed", "completed", context === "completed"],
            ];
            const menu =
                m("div.menu-container", { class: showMenu ? "menu-show" : undefined }, [
                    m("div.menu-shadow", { onclick: () => { doShowMenu(false); }}),
                    m("div.menu-spacer"),
                    m("nav.menu", [
                        m("ul.menu-list", navItems.map(([title, path, selected]) => {
                            return m("li", m(m.route.Link, {
                                class: "main-nav-item " + (selected ? "selected" : undefined),
                                href: `/?c=${path}`,
                                onclick: () => { doShowMenu(desktopLayout); },
                            }, title));
                        })),
                        m("h4.menu-username", [
                            "Logged in as ", m("span.username", username),
                        ]),
                        m("div.menu-logout",
                          m("button.text-button.on-background", { onclick: logout}, "Log out")),
                    ]),
                ]);

            // mobile-only (hidden on desktop by CSS); replaces the old
            // swipe-from-left-edge menu gesture, which conflicted with the
            // browser back gesture
            const bottomNav =
                m("nav.bottom-nav", { class: contextClass(context) },
                  navItems.map(([title, path, selected]) =>
                      m(m.route.Link, {
                          class: "bottom-nav-item" + (selected ? " selected" : ""),
                          href: `/?c=${path}`,
                      }, title)));

            return [
                header,
                m("div.page-container", { class: contextClass(context)}, [
                    menu,
                    m("main.todo-container", todoSections),
                ]),
                m("div.undo", { class: showUndo ? undefined : "undo-hidden" }, [
                    m("button.undo-button#undo-button", { onclick: () => {
                        const elem = document.getElementById("undo-button");
                        if (elem) {
                            elem.blur();
                        }
                        undo();
                    }, tabindex: showUndo ? 0 : -1}, "Undo"),
                    m("button.dismiss-button#dismiss-button", { onclick: () => {
                        const elem = document.getElementById("dismiss-button");
                        if (elem) {
                            elem.blur();
                        }
                        dismissUndo();
                    }, tabindex: showUndo ? 0 : -1}, "✕")]),
                modal ? undefined : m("button.fab", { onclick: () => {
                    m.route.set("/", createRoute(m.route.param("c")));
                }}, "+"),
                bottomNav,
                modal,
            ]; },
    };
};

export default TodoPage;
