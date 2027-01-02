# Changelog

## [0.18.0](https://github.com/risu729/pateat/compare/v0.17.0...v0.18.0) (2027-01-02)


### Features

* **extension:** list up to 100 cards for a login's card detail ([#2710](https://github.com/risu729/pateat/issues/2710)) ([0788aed](https://github.com/risu729/pateat/commit/0788aede5047c4aea4d0ad431af1970644788647))
* **extension:** order cards by the login item's name, not by generic words ([#2711](https://github.com/risu729/pateat/issues/2711)) ([3000d17](https://github.com/risu729/pateat/commit/3000d171160022c1a308b84ffc690ec73d7e39af))


### Bug Fixes

* **deps:** update recludat to v1.29.0 ([#2715](https://github.com/risu729/pateat/issues/2715)) ([c667b26](https://github.com/risu729/pateat/commit/c667b263bbf41a1184f2b6c6435e6b94a5389be0))
* **extension:** press a passkey page's button after a page that names a transfer ([#2717](https://github.com/risu729/pateat/issues/2717)) ([1e3b38e](https://github.com/risu729/pateat/commit/1e3b38efe19405285025f2388b925b77f7eb5027)), refs [#2635](https://github.com/risu729/pateat/issues/2635)
* **extension:** type again in an input the page focused itself ([#2716](https://github.com/risu729/pateat/issues/2716)) ([abc4f7d](https://github.com/risu729/pateat/commit/abc4f7d7920a0052f1951a2bdb6ac35f0483a5c4)), refs [#2709](https://github.com/risu729/pateat/issues/2709)
* **inference:** learn the passkey button the judge leaves out ([#2719](https://github.com/risu729/pateat/issues/2719)) ([00c3e0e](https://github.com/risu729/pateat/commit/00c3e0edb9eef4d5e21da8db7278a0b9a28e71f0)), refs [#2707](https://github.com/risu729/pateat/issues/2707)
* **login:** complete a login whose background tab opened the signed-in page ([#2718](https://github.com/risu729/pateat/issues/2718)) ([1f51826](https://github.com/risu729/pateat/commit/1f51826965e0b55dc413661bf2d6b2ff44bd11ae))

## [0.17.0](https://github.com/risu729/pateat/compare/v0.16.2...v0.17.0) (2027-01-02)


### Features

* **extension:** take Recludat's own name of the server ([#2703](https://github.com/risu729/pateat/issues/2703)) ([c0d7cca](https://github.com/risu729/pateat/commit/c0d7cca1d3c67953cdd70de4b6c76dd1820286ab)), refs [#2696](https://github.com/risu729/pateat/issues/2696)
* **login:** type an app's code on a page that resets a password ([#2692](https://github.com/risu729/pateat/issues/2692)) ([a224f89](https://github.com/risu729/pateat/commit/a224f89533c58a58ada4e12de20df2ad04403343))


### Bug Fixes

* **deps:** update dependency hono to v5.0.8 ([#2704](https://github.com/risu729/pateat/issues/2704)) ([85e40cb](https://github.com/risu729/pateat/commit/85e40cb8f4281f24750faf14f9acc9d8ddd250f6))
* **deps:** update dependency react-i18next to v18.0.6 ([#2701](https://github.com/risu729/pateat/issues/2701)) ([49cbb3d](https://github.com/risu729/pateat/commit/49cbb3d2b4a4dd8933e7d053d83199b15ef4bd1f))
* **deps:** update recludat to v1.27.10 ([#2699](https://github.com/risu729/pateat/issues/2699)) ([01737da](https://github.com/risu729/pateat/commit/01737da36f9f6287b0a3929056305491c672a4c6))
* **deps:** update recludat to v1.28.0 ([#2702](https://github.com/risu729/pateat/issues/2702)) ([e17a958](https://github.com/risu729/pateat/commit/e17a9584c3497ad5731fa44935fd6c6d599d9b86))
* **generation:** know a recovery page under a sign-in title ([#2693](https://github.com/risu729/pateat/issues/2693)) ([acf78e4](https://github.com/risu729/pateat/commit/acf78e493e05dae70e4711e6844689814c3dcc29))
* **generation:** take no password reset page for a sign-in start ([#2690](https://github.com/risu729/pateat/issues/2690)) ([75abec7](https://github.com/risu729/pateat/commit/75abec78215e2c617e7c27e1e30eae08042c719c))

## [0.16.2](https://github.com/risu729/pateat/compare/v0.16.1...v0.16.2) (2027-01-01)


### Bug Fixes

* **extension:** press the button of a passkey page with a help icon ([#2682](https://github.com/risu729/pateat/issues/2682)) ([24aeb56](https://github.com/risu729/pateat/commit/24aeb566496201e4b3c2bfb5f52e98662f4e5c10))

## [0.16.1](https://github.com/risu729/pateat/compare/v0.16.0...v0.16.1) (2027-01-01)


### Bug Fixes

* **login:** keep the login on a page that asks for the passkey once more ([#2679](https://github.com/risu729/pateat/issues/2679)) ([cbb16ef](https://github.com/risu729/pateat/commit/cbb16efce052a1955395bcfbdaab3d5c0f5ad0fc))
* **login:** type the identifier a passkey view asks for, without its step's password ([#2678](https://github.com/risu729/pateat/issues/2678)) ([a1d34ab](https://github.com/risu729/pateat/commit/a1d34abd48e4f0ac008a72d18508cd2424f84a8e))

## [0.16.0](https://github.com/risu729/pateat/compare/v0.15.1...v0.16.0) (2027-01-01)


### Features

* **extension:** go on with the login after its own master password question ([#2676](https://github.com/risu729/pateat/issues/2676)) ([2744d81](https://github.com/risu729/pateat/commit/2744d81fa699e79c653bc6486e74936650067c7e))
* **extension:** press the page's button after the popup's Fill during a login ([#2672](https://github.com/risu729/pateat/issues/2672)) ([8c88cfc](https://github.com/risu729/pateat/commit/8c88cfcfba0b263ce46e0539689ee2df9143b75b))
* **login:** press a page that confirms the person in a tab already signed in ([#2674](https://github.com/risu729/pateat/issues/2674)) ([aef9a3a](https://github.com/risu729/pateat/commit/aef9a3abd16da292230d16fcf916cace4387605f))


### Bug Fixes

* **api:** ask for a list's passkey button only when it shows one ([#2664](https://github.com/risu729/pateat/issues/2664)) ([#2666](https://github.com/risu729/pateat/issues/2666)) ([8112041](https://github.com/risu729/pateat/commit/8112041f95ea65c4019e190dcd35c0852d951a5e))
* **login:** enter the code a signed-in session is asked for again ([#2670](https://github.com/risu729/pateat/issues/2670)) ([0b28e18](https://github.com/risu729/pateat/commit/0b28e18f4d169011f04fd0ac1832a2ff0a306eb2))
* **login:** read a sign-in page whose labels are tied to no field ([#2669](https://github.com/risu729/pateat/issues/2669)) ([37d2af7](https://github.com/risu729/pateat/commit/37d2af7750cd11c0be09a41d45fe0ad751e5ddc2))
* **login:** wait for a slow page after a login moved to another host ([#2677](https://github.com/risu729/pateat/issues/2677)) ([2cb05a4](https://github.com/risu729/pateat/commit/2cb05a4047ae87efe6c4127d8800e910d7a328e0)), refs [#2635](https://github.com/risu729/pateat/issues/2635)

## [0.15.1](https://github.com/risu729/pateat/compare/v0.15.0...v0.15.1) (2027-01-01)


### Bug Fixes

* **login:** enter the next pages after a passkey answered at its stop ([#2660](https://github.com/risu729/pateat/issues/2660)) ([f00dd40](https://github.com/risu729/pateat/commit/f00dd4093b3eab708ccfebf592174b345c9085ff)), refs [#2635](https://github.com/risu729/pateat/issues/2635)

## [0.15.0](https://github.com/risu729/pateat/compare/v0.14.0...v0.15.0) (2027-01-01)


### Features

* **extension:** fill codes after a login without asking, on every page ([#2656](https://github.com/risu729/pateat/issues/2656)) ([2a1db61](https://github.com/risu729/pateat/commit/2a1db61e4ee5091886b17a06ad1d3d2367ddcd00))
* **extension:** press the button after the pictures that a mail names ([#2659](https://github.com/risu729/pateat/issues/2659)) ([8f01d87](https://github.com/risu729/pateat/commit/8f01d872a321c5f5194ee517851710677bed654e))


### Bug Fixes

* **deps:** update dependency lucide-react to v1.98.0 ([#2657](https://github.com/risu729/pateat/issues/2657)) ([f963adf](https://github.com/risu729/pateat/commit/f963adf47f542935c898e41d0f96ad88a1ad0bf0))
* **deps:** update recludat to v1.27.9 ([#2654](https://github.com/risu729/pateat/issues/2654)) ([74867a0](https://github.com/risu729/pateat/commit/74867a0234306f95d7559feb3e3eeaef23a63ce8))
* **login:** go on after a passkey button once the step learned a later page ([#2658](https://github.com/risu729/pateat/issues/2658)) ([b7fe758](https://github.com/risu729/pateat/commit/b7fe758bbae9b76470fde3d0c9ea790ca698e661))

## [0.14.0](https://github.com/risu729/pateat/compare/v0.13.2...v0.14.0) (2026-12-31)


### Features

* **extension:** pass a page that confirms the person by their passkey ([#2653](https://github.com/risu729/pateat/issues/2653)) ([a584848](https://github.com/risu729/pateat/commit/a584848d1401d046be3805b633decd715e93deb6))
* **extension:** press the button of a page that only confirms the person ([#2649](https://github.com/risu729/pateat/issues/2649)) ([90f6113](https://github.com/risu729/pateat/commit/90f6113aca545c919458c523ac3ef9cc570ac8d8))

## [0.13.2](https://github.com/risu729/pateat/compare/v0.13.1...v0.13.2) (2026-12-31)


### Bug Fixes

* **extension:** fill read-only fields from the page's own keys in every fill ([#2646](https://github.com/risu729/pateat/issues/2646)) ([03802ce](https://github.com/risu729/pateat/commit/03802ce2b4534007195d808fdd3dfd0a3b865822)), refs [#1467](https://github.com/risu729/pateat/issues/1467)
* **login:** do not take a communication error page for a refused sign-in ([#2648](https://github.com/risu729/pateat/issues/2648)) ([e6d3ab0](https://github.com/risu729/pateat/commit/e6d3ab08ec956eb3a73654af9796200ad8a7ae93))
* **login:** read a code page's sentence in a label that belongs to no control ([#2637](https://github.com/risu729/pateat/issues/2637)) ([25a49a3](https://github.com/risu729/pateat/commit/25a49a3d74b64dbae75b1b8941cecf90c5c7798c))
* **login:** read a code panel laid over the sign-in form ([#2638](https://github.com/risu729/pateat/issues/2638)) ([7485c73](https://github.com/risu729/pateat/commit/7485c732c3eab6f943f8aa238ff91bc83418c28e))
* **sync:** hold settings documents of up to 768 KiB ([#2650](https://github.com/risu729/pateat/issues/2650)) ([826944c](https://github.com/risu729/pateat/commit/826944cddc81415b9f119fb605998da97029b270))

## [0.13.1](https://github.com/risu729/pateat/compare/v0.13.0...v0.13.1) (2026-12-31)


### Bug Fixes

* **deps:** update dependency hono to v5.0.7 ([#2640](https://github.com/risu729/pateat/issues/2640)) ([a6a952d](https://github.com/risu729/pateat/commit/a6a952dc4118152195886b09eea3ac0cda28bb22))
* **extension:** fill a secret answer after a login from the field named as the question ([#2643](https://github.com/risu729/pateat/issues/2643)) ([fa735a3](https://github.com/risu729/pateat/commit/fa735a301b40a32f7516816a210c3adc01e9ed4f))
* **extension:** press a page's own keys for any value it takes no keyboard for ([#2641](https://github.com/risu729/pateat/issues/2641)) ([c0f29b3](https://github.com/risu729/pateat/commit/c0f29b375cc4916206938ec73829257a91983f5b)), refs [#1467](https://github.com/risu729/pateat/issues/1467)

## [0.13.0](https://github.com/risu729/pateat/compare/v0.12.1...v0.13.0) (2026-12-31)


### Features

* fill and submit a page that asks only for the birth date ([#2632](https://github.com/risu729/pateat/issues/2632)) ([1d1083e](https://github.com/risu729/pateat/commit/1d1083efb76949eeb9c34da7fd530d1655124268))


### Bug Fixes

* **deps:** update dependency lucide-react to v1.97.0 ([#2630](https://github.com/risu729/pateat/issues/2630)) ([3fdef12](https://github.com/risu729/pateat/commit/3fdef12d845f10dcd2304d5807a3e1d31301b093))
* **deps:** update recludat to v1.27.8 ([#2629](https://github.com/risu729/pateat/issues/2629)) ([db880f6](https://github.com/risu729/pateat/commit/db880f62ecca2af2bc2acf3ae9fa5e60d966c3bd))

## [0.12.1](https://github.com/risu729/pateat/compare/v0.12.0...v0.12.1) (2026-12-31)


### Bug Fixes

* **deps:** update recludat to v1.27.7 ([#2625](https://github.com/risu729/pateat/issues/2625)) ([9ed6482](https://github.com/risu729/pateat/commit/9ed648267cee9cc80643a85010559c4dad4b7362))
* **extension:** list the popup's accounts before the settings page's ([#2628](https://github.com/risu729/pateat/issues/2628)) ([3ca06f9](https://github.com/risu729/pateat/commit/3ca06f94d1202467aa26344152fafda1d1a79016))

## [0.12.0](https://github.com/risu729/pateat/compare/v0.11.5...v0.12.0) (2026-12-31)


### Features

* choose the pictures a mailed one-time password names ([#2624](https://github.com/risu729/pateat/issues/2624)) ([ea06b84](https://github.com/risu729/pateat/commit/ea06b84c022716800de22db5d4e20800d2231fd9))


### Bug Fixes

* **deps:** update dependency ai to v7.1.23 ([#2620](https://github.com/risu729/pateat/issues/2620)) ([5c450e2](https://github.com/risu729/pateat/commit/5c450e2565632b5108c4342d61a55ff6020af915))
* **deps:** update recludat to v1.27.6 ([#2623](https://github.com/risu729/pateat/issues/2623)) ([ea28811](https://github.com/risu729/pateat/commit/ea288119e9915728e919966621b167c95d61eae8))

## [0.11.5](https://github.com/risu729/pateat/compare/v0.11.4...v0.11.5) (2026-12-30)


### Bug Fixes

* **deps:** update recludat to v1.27.5 ([#2618](https://github.com/risu729/pateat/issues/2618)) ([d53c1a2](https://github.com/risu729/pateat/commit/d53c1a2dbad1128b2b6e347da7aa25a99e9c56cb))

## [0.11.4](https://github.com/risu729/pateat/compare/v0.11.3...v0.11.4) (2026-12-30)


### Bug Fixes

* **deps:** update recludat to v1.27.4 ([#2616](https://github.com/risu729/pateat/issues/2616)) ([a2da612](https://github.com/risu729/pateat/commit/a2da61275fb25ba2ad2f58f811b399bfc2c7f571))
* **extension:** read again when the settings change during a vault read ([#2614](https://github.com/risu729/pateat/issues/2614)) ([5437455](https://github.com/risu729/pateat/commit/5437455262397b8a6a770b6f96b7541f0e79a0bf))

## [0.11.3](https://github.com/risu729/pateat/compare/v0.11.2...v0.11.3) (2026-12-30)


### Bug Fixes

* **deps:** update recludat to v1.27.3 ([#2612](https://github.com/risu729/pateat/issues/2612)) ([21da2f5](https://github.com/risu729/pateat/commit/21da2f51d3ed16c3e7b3b6efb218ad32df00bf25))
* **extension:** ask again after a page announced itself anew ([#2613](https://github.com/risu729/pateat/issues/2613)) ([29e4986](https://github.com/risu729/pateat/commit/29e4986bd251d6a177d9ec9d322e9eddb692e678))


### Performance Improvements

* **extension:** read the vault once for a passkey signature ([#2610](https://github.com/risu729/pateat/issues/2610)) ([c88acbb](https://github.com/risu729/pateat/commit/c88acbbd3016d1ff8770a95ec411128f69305ea5))

## [0.11.2](https://github.com/risu729/pateat/compare/v0.11.1...v0.11.2) (2026-12-30)


### Bug Fixes

* **deps:** update recludat to v1.27.2 ([#2606](https://github.com/risu729/pateat/issues/2606)) ([577a00e](https://github.com/risu729/pateat/commit/577a00eaee12e8b95a24981e9439a4a005c6ae3a))
* **login:** describe a login page whose radio choice is already made ([#2603](https://github.com/risu729/pateat/issues/2603)) ([704de45](https://github.com/risu729/pateat/commit/704de45e33c980b22671999bd21df14d898bfa65))
* **login:** do not take a refusal page for a completed login ([#2607](https://github.com/risu729/pateat/issues/2607)) ([7054b9e](https://github.com/risu729/pateat/commit/7054b9edaba49319c35929068c56ee16f9150eda))
* **login:** tell a sign-in request that the site refused ([#2608](https://github.com/risu729/pateat/issues/2608)) ([8282079](https://github.com/risu729/pateat/commit/8282079310a616c76c84949d157bd52f646b15d6))
* **login:** type the identifier when the passkey button only opens its view ([#2604](https://github.com/risu729/pateat/issues/2604)) ([db8b9ad](https://github.com/risu729/pateat/commit/db8b9ad3cc5b53cc3e754e2993c04e7f7df77d9f))


### Performance Improvements

* **login:** check a managed vault once for each step ([#2609](https://github.com/risu729/pateat/issues/2609)) ([f9811ba](https://github.com/risu729/pateat/commit/f9811ba3a9be89458169308bf5ffe3338bb075ef))

## [0.11.1](https://github.com/risu729/pateat/compare/v0.11.0...v0.11.1) (2026-12-30)


### Bug Fixes

* **login:** keep a login that begins while a frame waits for the vault ([#2601](https://github.com/risu729/pateat/issues/2601)) ([232fc79](https://github.com/risu729/pateat/commit/232fc7929169059f51b8c28e5da5cca4e0ba871c))
* **passkeys:** do not take a home page's offers for a transfer page ([#2599](https://github.com/risu729/pateat/issues/2599)) ([93b5ab3](https://github.com/risu729/pateat/commit/93b5ab3d0a87b660a837b78fbb0ee2faa3705cb3))


### Performance Improvements

* **vault:** read a managed vault fewer times before a login starts ([#2602](https://github.com/risu729/pateat/issues/2602)) ([4ee1267](https://github.com/risu729/pateat/commit/4ee1267f0ab24a2c69fd20f48c58185c8c239779))

## [0.11.0](https://github.com/risu729/pateat/compare/v0.10.0...v0.11.0) (2026-12-30)


### Features

* **extension:** fill a secret answer and a whole phone number during a login ([#2597](https://github.com/risu729/pateat/issues/2597)) ([27d4036](https://github.com/risu729/pateat/commit/27d40365d58bd656c3f60a70e9709b2ea91a58de))
* **login:** choose mail where a site asks where to send its code ([#2598](https://github.com/risu729/pateat/issues/2598)) ([cc7b296](https://github.com/risu729/pateat/commit/cc7b29696b1c77480b5d5c71cc3569eb57df1752))
* **passkeys:** answer a passkey asked again after the login ([#2594](https://github.com/risu729/pateat/issues/2594)) ([b239585](https://github.com/risu729/pateat/commit/b239585231a542ae43604b83253904353d557bf2))

## [0.10.0](https://github.com/risu729/pateat/compare/v0.9.4...v0.10.0) (2026-12-30)


### Features

* **extension:** fill the saved password on a registration page ([#2589](https://github.com/risu729/pateat/issues/2589)) ([bcd6ce0](https://github.com/risu729/pateat/commit/bcd6ce0a45c2aa2d2d227beaf1e77e24d0b361fa)), refs [#2551](https://github.com/risu729/pateat/issues/2551)
* **extension:** say that a platform authenticator is available ([#2586](https://github.com/risu729/pateat/issues/2586)) ([7e1a54b](https://github.com/risu729/pateat/commit/7e1a54bb1ca0fd87b53407915d1b8c8ab953b846)), refs [#2555](https://github.com/risu729/pateat/issues/2555)
* say why a sign-in page was not sent for a recipe ([#2585](https://github.com/risu729/pateat/issues/2585)) ([e63df71](https://github.com/risu729/pateat/commit/e63df7168119a4883046798e093cf183938303f2)), refs [#2546](https://github.com/risu729/pateat/issues/2546)

## [0.9.4](https://github.com/risu729/pateat/compare/v0.9.3...v0.9.4) (2026-12-30)


### Bug Fixes

* **login:** fill a slot from the vault field of its name on another device ([#2581](https://github.com/risu729/pateat/issues/2581)) ([3c63d6d](https://github.com/risu729/pateat/commit/3c63d6d67bcee17bf744e24f07fc7d8b2653f887))

## [0.9.3](https://github.com/risu729/pateat/compare/v0.9.2...v0.9.3) (2026-12-30)


### Bug Fixes

* **deps:** update dependency ai to v7.1.22 ([#2579](https://github.com/risu729/pateat/issues/2579)) ([bffe0d3](https://github.com/risu729/pateat/commit/bffe0d378a7dc284d5e1fc43dd59270b3971a4be))
* **deps:** update recludat to v1.26.3 ([#2567](https://github.com/risu729/pateat/issues/2567)) ([60c23e8](https://github.com/risu729/pateat/commit/60c23e8e1326102d23fd4a13d0633b38c99c40a8))
* **deps:** update recludat to v1.27.0 ([#2571](https://github.com/risu729/pateat/issues/2571)) ([49f1715](https://github.com/risu729/pateat/commit/49f1715c4327a987feeec16e73fdb78cd81937f9))
* don't take a page's fixed sign-out link for a sign-in ([#2574](https://github.com/risu729/pateat/issues/2574)) ([b0ebc95](https://github.com/risu729/pateat/commit/b0ebc957a16046c8c7279d81cd2a8772147a8a6a)), refs [#2564](https://github.com/risu729/pateat/issues/2564)
* end a refused login when its tab moves to another site ([#2578](https://github.com/risu729/pateat/issues/2578)) ([800a2d5](https://github.com/risu729/pateat/commit/800a2d52ac10d4fa74028d03476b64ce165feb1b)), refs [#2576](https://github.com/risu729/pateat/issues/2576)
* **extension:** go on with the password when a page shows no passkey button ([#2575](https://github.com/risu729/pateat/issues/2575)) ([6242790](https://github.com/risu729/pateat/commit/624279048c377ff9f31c78224b0ab0b00c53028f)), refs [#2555](https://github.com/risu729/pateat/issues/2555)
* **extension:** leave a picture's characters and the button to the person ([#2577](https://github.com/risu729/pateat/issues/2577)) ([d5ca5d9](https://github.com/risu729/pateat/commit/d5ca5d96ebebee75a694f3e834c3833b0c474f9f)), refs [#2556](https://github.com/risu729/pateat/issues/2556)
* **extension:** press the page's passkey button before the identifier ([#2569](https://github.com/risu729/pateat/issues/2569)) ([a069951](https://github.com/risu729/pateat/commit/a069951aa073fdf34d20534113d2bc38eb3b7c1b)), refs [#2557](https://github.com/risu729/pateat/issues/2557)
* **extension:** type the last character again for a button that stays disabled ([#2572](https://github.com/risu729/pateat/issues/2572)) ([ff55199](https://github.com/risu729/pateat/commit/ff5519998c03ae815edd4d6703fe1f1474b74bd7)), refs [#2554](https://github.com/risu729/pateat/issues/2554)
* **extension:** wait out a page that is only a robot check ([#2580](https://github.com/risu729/pateat/issues/2580)) ([77d4adc](https://github.com/risu729/pateat/commit/77d4adc42d1bdcd066c6118542f4534832df601e)), refs [#2559](https://github.com/risu729/pateat/issues/2559)
* fill pages after the login from a managed vault ([#2570](https://github.com/risu729/pateat/issues/2570)) ([419de57](https://github.com/risu729/pateat/commit/419de57fb4664b5d0cc76166c78ff9ae61491171)), refs [#2562](https://github.com/risu729/pateat/issues/2562)
* fill the phone number's last digits past memos ([#2573](https://github.com/risu729/pateat/issues/2573)) ([96e338a](https://github.com/risu729/pateat/commit/96e338afd2a8090aed0e46da1fd13dc49b360616)), refs [#2545](https://github.com/risu729/pateat/issues/2545)

## [0.9.2](https://github.com/risu729/pateat/compare/v0.9.1...v0.9.2) (2026-12-29)


### Bug Fixes

* **extension:** go on with a login when the vault changes during a step ([#2542](https://github.com/risu729/pateat/issues/2542)) ([2c8cd88](https://github.com/risu729/pateat/commit/2c8cd88de2a4f053fd037790c85723cbfe7af94d))
* **extension:** keep the day's repair while the saved username does not fit ([#2544](https://github.com/risu729/pateat/issues/2544)) ([ea88f5e](https://github.com/risu729/pateat/commit/ea88f5e1ec86a293fdf4d1a10b009e412051ebb4)), refs [#2541](https://github.com/risu729/pateat/issues/2541)

## [0.9.1](https://github.com/risu729/pateat/compare/v0.9.0...v0.9.1) (2026-12-29)


### Bug Fixes

* **deps:** update recludat to v1.26.2 ([#2537](https://github.com/risu729/pateat/issues/2537)) ([c1d563e](https://github.com/risu729/pateat/commit/c1d563ea6e2afe6dc3e85b9c801ec79cab4c8a8e))
* **managed:** tell the agent that a reloaded page still waits for its recipe ([#2539](https://github.com/risu729/pateat/issues/2539)) ([8cc2a73](https://github.com/risu729/pateat/commit/8cc2a73d7c7e8b4c72107ab36bb4c9378f3afe41))

## [0.9.0](https://github.com/risu729/pateat/compare/v0.8.0...v0.9.0) (2026-12-28)


### Features

* close a site's notice of a sign-in Pateat made ([#2529](https://github.com/risu729/pateat/issues/2529)) ([397e2a1](https://github.com/risu729/pateat/commit/397e2a15aa63d197fa02e8c65dc08602fdb6bda9))


### Bug Fixes

* **deps:** update dependency @tanstack/react-query to v5.108.11 ([#2532](https://github.com/risu729/pateat/issues/2532)) ([c4721b3](https://github.com/risu729/pateat/commit/c4721b31cabbfe863bf05d2dfda51090b5d61477))
* **deps:** update dependency @tanstack/react-query to v5.109.0 ([#2534](https://github.com/risu729/pateat/issues/2534)) ([c2db5d2](https://github.com/risu729/pateat/commit/c2db5d2538e79173f8641c9488458cc45e9979fe))

## [0.8.0](https://github.com/risu729/pateat/compare/v0.7.0...v0.8.0) (2026-12-28)


### Features

* **login:** leave a page that says its session timed out ([#2522](https://github.com/risu729/pateat/issues/2522)) ([de8b6d0](https://github.com/risu729/pateat/commit/de8b6d09553b98478b9afc6ea694e249d6ed32f7)), refs [#2347](https://github.com/risu729/pateat/issues/2347)


### Bug Fixes

* **deps:** update ai sdk ([#2523](https://github.com/risu729/pateat/issues/2523)) ([32fd3fc](https://github.com/risu729/pateat/commit/32fd3fcdc3c1f306c79a6c6bdf2c71c86da979ab))
* **extension:** keep asking a page that has not answered the popup yet ([#2525](https://github.com/risu729/pateat/issues/2525)) ([83b1593](https://github.com/risu729/pateat/commit/83b159337aa509423c473b76f016fae3428f0428))
* **extension:** take a sent code by email or SMS, whichever comes ([#2511](https://github.com/risu729/pateat/issues/2511)) ([3837eb1](https://github.com/risu729/pateat/commit/3837eb1358f9033c1145fec5dce95719b1f0ed7d))
* **login:** go on to another code's input at the same address ([#2517](https://github.com/risu729/pateat/issues/2517)) ([841b995](https://github.com/risu729/pateat/commit/841b995ff03967e68608529735f6ef5c7965fcb9))
* **login:** go on when a site shows its next page in the same document ([#2513](https://github.com/risu729/pateat/issues/2513)) ([7dd68e6](https://github.com/risu729/pateat/commit/7dd68e68593620bc58915589e0d821f06bca6276))
* **login:** read a code page a site draws after the result settled ([#2516](https://github.com/risu729/pateat/issues/2516)) ([eeca3bc](https://github.com/risu729/pateat/commit/eeca3bcfc55fa7cd85ddb31972ff6d0f8025fe5d)), refs [#1670](https://github.com/risu729/pateat/issues/1670)
* **login:** start again once when a robot check leaves the tab at its sign-in ([#2527](https://github.com/risu729/pateat/issues/2527)) ([a0fae38](https://github.com/risu729/pateat/commit/a0fae38dabe93b0299515a3c52c671a1e10b0b6f))

## [0.7.0](https://github.com/risu729/pateat/compare/v0.6.4...v0.7.0) (2026-12-27)


### Features

* **cards:** fill a holder name split over two inputs, in kana when asked ([#2509](https://github.com/risu729/pateat/issues/2509)) ([c478bae](https://github.com/risu729/pateat/commit/c478bae7b98bdbde8e34dd1ce22455ea479efd37))


### Bug Fixes

* **deps:** update dependency hono to v5.0.6 ([#2508](https://github.com/risu729/pateat/issues/2508)) ([7ec09ae](https://github.com/risu729/pateat/commit/7ec09aee8720fbff47b62b07a944fa1b4b665b73))
* **inference:** keep a card form whose holder name is in several inputs ([#2505](https://github.com/risu729/pateat/issues/2505)) ([bc5d2d2](https://github.com/risu729/pateat/commit/bc5d2d27920a185267d335ae87373ef931f59db6))
* **login:** read a sign-in in a layer over the whole page as a dialog ([#2507](https://github.com/risu729/pateat/issues/2507)) ([55bd8bb](https://github.com/risu729/pateat/commit/55bd8bbebc2c9d930178e250f53143d7b2e087d2))

## [0.6.4](https://github.com/risu729/pateat/compare/v0.6.3...v0.6.4) (2026-12-26)


### Bug Fixes

* **extension:** let a page's newer announcement decide its SSO offer ([#2503](https://github.com/risu729/pateat/issues/2503)) ([4806be8](https://github.com/risu729/pateat/commit/4806be8d4ac7c61098ff02f4d7556cd9bdcd9884))

## [0.6.3](https://github.com/risu729/pateat/compare/v0.6.2...v0.6.3) (2026-12-26)


### Bug Fixes

* **api:** keep a mailed link's page whose code input the judge does not name ([#2498](https://github.com/risu729/pateat/issues/2498)) ([456de91](https://github.com/risu729/pateat/commit/456de91ff4286b62a48cda843bee72ce0e554297)), refs [#2486](https://github.com/risu729/pateat/issues/2486)
* **extension:** keep a timed pause across the extension's reload ([#2501](https://github.com/risu729/pateat/issues/2501)) ([3899c17](https://github.com/risu729/pateat/commit/3899c17d08c0619eb96ab61f191727115a8c63cf))
* **extension:** let Log in now replace a login that only waits for the person ([#2500](https://github.com/risu729/pateat/issues/2500)) ([ab823a9](https://github.com/risu729/pateat/commit/ab823a9130d0a0986ba3655df5d0d31327abd3a5))
* **extension:** open a mailed link for an item with a passkey alone ([#2502](https://github.com/risu729/pateat/issues/2502)) ([a386167](https://github.com/risu729/pateat/commit/a386167f80a4eb9240b0e7d67d62cae1c7de1904))

## [0.6.2](https://github.com/risu729/pateat/compare/v0.6.1...v0.6.2) (2026-12-26)


### Bug Fixes

* **deps:** update dependency @tanstack/react-query to v5.108.10 ([#2495](https://github.com/risu729/pateat/issues/2495)) ([b267980](https://github.com/risu729/pateat/commit/b267980776ca3b8b1b56c95b64f728f7be78489f))
* **deps:** update recludat to v1.26.1 ([#2497](https://github.com/risu729/pateat/issues/2497)) ([8e6bf5e](https://github.com/risu729/pateat/commit/8e6bf5e50526549d7e3a1d8734388bc4d2b9ad33))
* **login:** go on after a page's own passkey request, a long tel code field and a form at its own URL ([#2493](https://github.com/risu729/pateat/issues/2493)) ([85dbd7d](https://github.com/risu729/pateat/commit/85dbd7da25da33ec487118e3f0d70ba02f2e0d48)), refs [#2486](https://github.com/risu729/pateat/issues/2486)

## [0.6.1](https://github.com/risu729/pateat/compare/v0.6.0...v0.6.1) (2026-12-26)


### Bug Fixes

* **extension:** fill the new page when a page is reloaded before its fill ([#2492](https://github.com/risu729/pateat/issues/2492)) ([4d0491f](https://github.com/risu729/pateat/commit/4d0491f45f6d4b86e2be4afe4d5fe022e0841e5e)), refs [#2486](https://github.com/risu729/pateat/issues/2486)
* **extension:** give each managed vault read its turn before its time starts ([#2490](https://github.com/risu729/pateat/issues/2490)) ([f012c78](https://github.com/risu729/pateat/commit/f012c781481c3171222a7b2b9f1438e3f5712ce1)), refs [#2486](https://github.com/risu729/pateat/issues/2486)

## [0.6.0](https://github.com/risu729/pateat/compare/v0.5.0...v0.6.0) (2026-12-26)


### Features

* **extension:** allow a site's windows during Pateat's login ([#2477](https://github.com/risu729/pateat/issues/2477)) ([5f7709f](https://github.com/risu729/pateat/commit/5f7709f704fcc628cc7c11225b47cda5dd9b17ad))
* **extension:** fill a sure card without a click on an issuer's page ([#2383](https://github.com/risu729/pateat/issues/2383)) ([#2483](https://github.com/risu729/pateat/issues/2483)) ([6638517](https://github.com/risu729/pateat/commit/66385179086e875f94a55bbb43b18a68e161c499))
* **extension:** tell a managed browser's agent how a login goes ([#2489](https://github.com/risu729/pateat/issues/2489)) ([57924f0](https://github.com/risu729/pateat/commit/57924f0f3f6822f72dee256c90efd4fbdd87404d))


### Bug Fixes

* **deps:** update recludat to v1.25.0 ([#2485](https://github.com/risu729/pateat/issues/2485)) ([a2483f3](https://github.com/risu729/pateat/commit/a2483f3da89a373ea7a516a5c98048f1ec6e80fd))
* **extension:** fill the form open in front of a hidden account list ([#2484](https://github.com/risu729/pateat/issues/2484)) ([aea11b1](https://github.com/risu729/pateat/commit/aea11b1633ab7cbd18d80229d3342aa600f12871))
* **extension:** press a code's button after the page only checked its field ([#2488](https://github.com/risu729/pateat/issues/2488)) ([d9b357f](https://github.com/risu729/pateat/commit/d9b357fcb5952b03d073f811834eba38aef9896d))
* **extension:** take the account number of the kind a card page asks for ([#2478](https://github.com/risu729/pateat/issues/2478)) ([2de132f](https://github.com/risu729/pateat/commit/2de132f1e69b8bffff8f92951b1555eaf3758905))
* **extension:** type a second mailed code on the host a login moved to ([#2480](https://github.com/risu729/pateat/issues/2480)) ([3196f0e](https://github.com/risu729/pateat/commit/3196f0e4ec00606d27199fa9da9ae6e4e9385f02))

## [0.5.0](https://github.com/risu729/pateat/compare/v0.4.0...v0.5.0) (2026-12-26)


### Features

* **login:** wait for a sent code from the login's first click ([#1670](https://github.com/risu729/pateat/issues/1670)) ([#2474](https://github.com/risu729/pateat/issues/2474)) ([4155fea](https://github.com/risu729/pateat/commit/4155feaa58c005004cdbad1a8c27209941cd96b6))


### Bug Fixes

* **deps:** update recludat to v1.24.0 ([#2475](https://github.com/risu729/pateat/issues/2475)) ([f45cbe7](https://github.com/risu729/pateat/commit/f45cbe7f20d599ecb93e360cfc5af5b835866025))
* **extension:** fill Docker's code beside an advert and a kept card without a login ([#2473](https://github.com/risu729/pateat/issues/2473)) ([d1de884](https://github.com/risu729/pateat/commit/d1de8846f02b45b2834160320bf82bad7c8e2528))
* **login:** learn a passkey page whose button the form also has ([#2470](https://github.com/risu729/pateat/issues/2470)) ([9cdc68c](https://github.com/risu729/pateat/commit/9cdc68c1b480827a0474b1f88a278b29737d1526)), refs [#2063](https://github.com/risu729/pateat/issues/2063)

## [0.4.0](https://github.com/risu729/pateat/compare/v0.3.0...v0.4.0) (2026-12-26)


### Features

* **extension:** answer autofill and related-origin passkeys when managed ([#2455](https://github.com/risu729/pateat/issues/2455)) ([56298c7](https://github.com/risu729/pateat/commit/56298c7ea28d7c7b28e1c9355c961f1431777944))
* **extension:** learn a code page that opens directly and sign in there ([#2454](https://github.com/risu729/pateat/issues/2454)) ([7c206d1](https://github.com/risu729/pateat/commit/7c206d1fabc78dacc465d2e715a769eb0dc87f67))
* **login:** choose the card of an issuer's check by its name or the AI ([#2452](https://github.com/risu729/pateat/issues/2452)) ([964d471](https://github.com/risu729/pateat/commit/964d471bc56ad7add6e9849965567ce3a6fe5840))
* **login:** fill the paying account's last digits on a card issuer's check ([#2453](https://github.com/risu729/pateat/issues/2453)) ([6bb98c3](https://github.com/risu729/pateat/commit/6bb98c3d9e7d96f5c029e56fcd5ee2b992187d39))
* **login:** type an authenticator code on another origin of the site ([#2447](https://github.com/risu729/pateat/issues/2447)) ([a03b991](https://github.com/risu729/pateat/commit/a03b991527c11898b0c1e865c71bd8e6e126cd5d)), refs [#2423](https://github.com/risu729/pateat/issues/2423)
* **popup:** say that Chrome may have blocked a site's window ([#2465](https://github.com/risu729/pateat/issues/2465)) ([47ddbf7](https://github.com/risu729/pateat/commit/47ddbf7eb5442c697288847edcce96932593a174)), refs [#2210](https://github.com/risu729/pateat/issues/2210)
* **vault:** use cards and identities in managed browsers ([#2463](https://github.com/risu729/pateat/issues/2463)) ([e842ef9](https://github.com/risu729/pateat/commit/e842ef92f16b090b9f23e91cb9808c211bde9458))


### Bug Fixes

* **deps:** update dependency i18next to v27.2.17 ([#2467](https://github.com/risu729/pateat/issues/2467)) ([8194cea](https://github.com/risu729/pateat/commit/8194ceaa8a8a29443187b4792dae3ffc68ba0eeb))
* **deps:** update recludat to v1.21.0 ([#2458](https://github.com/risu729/pateat/issues/2458)) ([a46a77b](https://github.com/risu729/pateat/commit/a46a77b917040c746aa9254ef4013ee49df09c4d))
* **deps:** update recludat to v1.21.1 ([#2460](https://github.com/risu729/pateat/issues/2460)) ([5d010a1](https://github.com/risu729/pateat/commit/5d010a1f0bd0b5bae3d2d04e3bc39b4a289864af))
* **deps:** update recludat to v1.22.0 ([#2464](https://github.com/risu729/pateat/issues/2464)) ([ae3feed](https://github.com/risu729/pateat/commit/ae3feed7dfaf68e694a7f0da251d881edb56c51b))
* **extension:** read managed usernames on pages their items do not match ([#2461](https://github.com/risu729/pateat/issues/2461)) ([0e55f25](https://github.com/risu729/pateat/commit/0e55f252c4661b6139fdf00820ee13a96a56cf5b))
* **generation:** keep a code page that follows a mailed link ([#2384](https://github.com/risu729/pateat/issues/2384)) ([#2450](https://github.com/risu729/pateat/issues/2450)) ([5a01efa](https://github.com/risu729/pateat/commit/5a01efa495bc6581f6b4c89a55a847b8464a4c14))
* **login:** end a login in the tab its site opened ([#2462](https://github.com/risu729/pateat/issues/2462)) ([2f5a3f7](https://github.com/risu729/pateat/commit/2f5a3f72900e1d10f47388e3414148ec07499f18))
* **login:** judge a card form whose inputs only numbered ids name ([#2449](https://github.com/risu729/pateat/issues/2449)) ([0f2d602](https://github.com/risu729/pateat/commit/0f2d60218018088620df5b97fd20ba7cd7f0a060)), refs [#2383](https://github.com/risu729/pateat/issues/2383)

## [0.3.0](https://github.com/risu729/pateat/compare/v0.2.0...v0.3.0) (2026-12-25)


### Features

* **api:** identify Lustret's Worker by Cloudflare's token ([#2404](https://github.com/risu729/pateat/issues/2404)) ([41a944b](https://github.com/risu729/pateat/commit/41a944be034f90520bdf7cce8bef08b45432428d))
* **api:** log whether fumi's token names fumi's Worker ([#2407](https://github.com/risu729/pateat/issues/2407)) ([d05e621](https://github.com/risu729/pateat/commit/d05e621a769fb4eafa22e96fb1784b9cb4437898))
* **login:** choose the account by the address a password page shows ([#2409](https://github.com/risu729/pateat/issues/2409)) ([20321ba](https://github.com/risu729/pateat/commit/20321ba9481e1d8b7fb50c802d26fd74f46bdde9))
* **login:** choose the mailed code and have it sent without a password ([#2396](https://github.com/risu729/pateat/issues/2396)) ([fb8834b](https://github.com/risu729/pateat/commit/fb8834bd102b5de1083ef78171e592a4bfa1523f))
* **login:** decline to register the browser on a code's page ([#2387](https://github.com/risu729/pateat/issues/2387)) ([3649bfe](https://github.com/risu729/pateat/commit/3649bfe5c244a73c50b3a3df235013633a7d0a91)), refs [#2327](https://github.com/risu729/pateat/issues/2327)
* **login:** fill a card's expiry and security code after the login ([#2428](https://github.com/risu729/pateat/issues/2428)) ([68b61fa](https://github.com/risu729/pateat/commit/68b61facaa18ae63b36bb5b72bfcd90694a92d07)), refs [#2383](https://github.com/risu729/pateat/issues/2383)
* **login:** fill a mailed code that a page asks for after the login ([#2419](https://github.com/risu729/pateat/issues/2419)) ([b6994d4](https://github.com/risu729/pateat/commit/b6994d4065035a9a6ffd21cdafc36f05524665ec)), refs [#2382](https://github.com/risu729/pateat/issues/2382)
* **login:** fill a sign-in page's password marked new-password ([#2334](https://github.com/risu729/pateat/issues/2334)) ([#2438](https://github.com/risu729/pateat/issues/2438)) ([413082b](https://github.com/risu729/pateat/commit/413082bd620bb07330d03c47472889e2fbe71431))
* **login:** keep a refused password from being sent again ([#2398](https://github.com/risu729/pateat/issues/2398)) ([31b1c5c](https://github.com/risu729/pateat/commit/31b1c5c300d9ca185685c4395534f9a8a9e2ade2))
* **login:** press a sign-in button that names no provider ([#2388](https://github.com/risu729/pateat/issues/2388)) ([bd33e65](https://github.com/risu729/pateat/commit/bd33e659a3104cfa5e5c1d5d3472dc6c086a2a38)), refs [#2351](https://github.com/risu729/pateat/issues/2351)
* **login:** press a sign-in entry whose URL returns only to the top page ([#2389](https://github.com/risu729/pateat/issues/2389)) ([7560a45](https://github.com/risu729/pateat/commit/7560a45ad4bc84d2f6166c225d8c1ccde2162621))
* **login:** press the only account a list shows ([#2441](https://github.com/risu729/pateat/issues/2441)) ([bdeb8ae](https://github.com/risu729/pateat/commit/bdeb8ae714a36af363ed8dfc68eb47f047bf1dae))
* **login:** press the passkey button of a form behind a list of accounts ([#2434](https://github.com/risu729/pateat/issues/2434)) ([3a644fd](https://github.com/risu729/pateat/commit/3a644fd3b10c1d3c604e441092d291b352d6e8a9))
* **login:** press the send button on a page that takes its own code ([#2343](https://github.com/risu729/pateat/issues/2343)) ([#2436](https://github.com/risu729/pateat/issues/2436)) ([8407dd2](https://github.com/risu729/pateat/commit/8407dd21b5875e2d118cdc99ba26fd0f7d814bb2))
* **login:** sign in without staying signed in when a code's page asks ([#2401](https://github.com/risu729/pateat/issues/2401)) ([72a8386](https://github.com/risu729/pateat/commit/72a838685eb47bdc07d14cb36819f9be659dca13)), refs [#2344](https://github.com/risu729/pateat/issues/2344)
* **login:** type a code asked for after a mailed link ([#2384](https://github.com/risu729/pateat/issues/2384)) ([#2430](https://github.com/risu729/pateat/issues/2430)) ([6c063fc](https://github.com/risu729/pateat/commit/6c063fc269b444b5c9e65a73083525e926c4be8b))


### Bug Fixes

* **card:** fill an input whose end a gradient mask fades ([#2427](https://github.com/risu729/pateat/issues/2427)) ([e6566fc](https://github.com/risu729/pateat/commit/e6566fc555ee0025880f90d07ca0bd20ff623013)), refs [#2410](https://github.com/risu729/pateat/issues/2410)
* **deps:** update recludat to v1.19.0 ([#2386](https://github.com/risu729/pateat/issues/2386)) ([1d6409f](https://github.com/risu729/pateat/commit/1d6409fd73159dee05ba9e4970fced27ba3d2ac0))
* **deps:** update recludat to v1.20.0 ([#2395](https://github.com/risu729/pateat/issues/2395)) ([d36cdc7](https://github.com/risu729/pateat/commit/d36cdc796dead98420477ac641829385fb18f210))
* **extension:** keep an SSO flow when the page before announces late ([#2402](https://github.com/risu729/pateat/issues/2402)) ([7569b18](https://github.com/risu729/pateat/commit/7569b1859924807720a121c247c1b1cab10b5f19)), refs [#2329](https://github.com/risu729/pateat/issues/2329)
* **extension:** repair a page whose button is missing while its login runs ([#2361](https://github.com/risu729/pateat/issues/2361)) ([bb4feaa](https://github.com/risu729/pateat/commit/bb4feaabd4eee9e0a1f5b15ea4acc1b03ac1679e)), refs [#2333](https://github.com/risu729/pateat/issues/2333)
* **generation:** judge a page again after its judgement failed ([#2445](https://github.com/risu729/pateat/issues/2445)) ([c41719d](https://github.com/risu729/pateat/commit/c41719d8c8abb6ed10ba2f8b6a4a22605b80f95d)), refs [#2292](https://github.com/risu729/pateat/issues/2292)
* **generation:** make a model call that timed out once more ([#2425](https://github.com/risu729/pateat/issues/2425)) ([29775a3](https://github.com/risu729/pateat/commit/29775a310ac2c9237809f1df729484bc6fc98a8b)), refs [#2292](https://github.com/risu729/pateat/issues/2292)
* **generation:** name the button for another account as the sign-in entry ([#2406](https://github.com/risu729/pateat/issues/2406)) ([135894c](https://github.com/risu729/pateat/commit/135894c72caf72dd710ec767a0632bd4660efb83)), refs [#2399](https://github.com/risu729/pateat/issues/2399)
* **login:** answer a verification page's secret question from a hidden field ([#2416](https://github.com/risu729/pateat/issues/2416)) ([4ad2e54](https://github.com/risu729/pateat/commit/4ad2e5454eaa3d32bbdfaf1b9b3fee8792dd95d2)), refs [#2371](https://github.com/risu729/pateat/issues/2371)
* **login:** count a login with the page's own account as automatic ([#2435](https://github.com/risu729/pateat/issues/2435)) ([c956772](https://github.com/risu729/pateat/commit/c95677268e8d24accf1744dee747913504028494)), refs [#2351](https://github.com/risu729/pateat/issues/2351)
* **login:** end an SSO login whose site page stays and proves nothing ([#2414](https://github.com/risu729/pateat/issues/2414)) ([806700c](https://github.com/risu729/pateat/commit/806700c24096ad271c0f03e7405a7bee3b4847aa)), refs [#2374](https://github.com/risu729/pateat/issues/2374)
* **login:** find a mailed code's field that only its name or row names ([#2446](https://github.com/risu729/pateat/issues/2446)) ([268d754](https://github.com/risu729/pateat/commit/268d7545413ecb53f440b1fa3596d18b7777fdc5)), refs [#2382](https://github.com/risu729/pateat/issues/2382)
* **login:** find a passkey button away from the login form ([#2391](https://github.com/risu729/pateat/issues/2391)) ([054f368](https://github.com/risu729/pateat/commit/054f368544806a1d4e98830ab435319c6ad8b0a3)), refs [#2346](https://github.com/risu729/pateat/issues/2346)
* **login:** find sign-in fields whose names change with every load ([#2397](https://github.com/risu729/pateat/issues/2397)) ([d9c051e](https://github.com/risu729/pateat/commit/d9c051e4bca3151792be346e59b86a7a1046e627))
* **login:** find the SSO account beside other items with its username ([#2413](https://github.com/risu729/pateat/issues/2413)) ([2c50a28](https://github.com/risu729/pateat/commit/2c50a28c4a94c67d23c1fbbf5e4402290e187c92))
* **login:** give the page after an entry press time to show its sign-in ([#2412](https://github.com/risu729/pateat/issues/2412)) ([266b3b8](https://github.com/risu729/pateat/commit/266b3b834b2506211c0a94a09f5b31b0156f26a4)), refs [#2350](https://github.com/risu729/pateat/issues/2350)
* **login:** go on after a page the person leaves only after the watch ran out ([#2424](https://github.com/risu729/pateat/issues/2424)) ([5bc2556](https://github.com/risu729/pateat/commit/5bc2556460a83083d7c85b0c7eea6f529abebef6)), refs [#2372](https://github.com/risu729/pateat/issues/2372)
* **login:** go on to the app's code after a sent one in the same input ([#2394](https://github.com/risu729/pateat/issues/2394)) ([871b6d7](https://github.com/risu729/pateat/commit/871b6d7b5f0fccd1495c39b90b8bd9533d96cf94)), refs [#2292](https://github.com/risu729/pateat/issues/2292)
* **login:** open a mailed sign-in link for an item with a password too ([#2411](https://github.com/risu729/pateat/issues/2411)) ([968d891](https://github.com/risu729/pateat/commit/968d8915ba45ef686a0aebf8ae76f1f8bc22a361)), refs [#2384](https://github.com/risu729/pateat/issues/2384)
* **login:** read the managed vault every 30 seconds while a login waits ([#2437](https://github.com/risu729/pateat/issues/2437)) ([#2444](https://github.com/risu729/pateat/issues/2444)) ([2eb78b1](https://github.com/risu729/pateat/commit/2eb78b1a52ce174adbfb9478e7b7784d9b90eb71))
* **login:** see a list's row whose button has no words ([#2417](https://github.com/risu729/pateat/issues/2417)) ([51cfc2d](https://github.com/risu729/pateat/commit/51cfc2ddcb1e855f70b199c69e6d474c8d01b194)), refs [#2365](https://github.com/risu729/pateat/issues/2365)
* **login:** start at the password page a list of accounts leads to ([#2420](https://github.com/risu729/pateat/issues/2420)) ([d25821c](https://github.com/risu729/pateat/commit/d25821c126a53dc5faea74b66074532dc4805934))
* **login:** start no password alone where the form asks for the account ([#2393](https://github.com/risu729/pateat/issues/2393)) ([798cef7](https://github.com/risu729/pateat/commit/798cef7c4b0d1ddd56a677b7a3042e31efcf54f4)), refs [#2342](https://github.com/risu729/pateat/issues/2342)
* **login:** take 初めて and はじめて for the same secret question ([#2371](https://github.com/risu729/pateat/issues/2371)) ([#2431](https://github.com/risu729/pateat/issues/2431)) ([ab8fe7f](https://github.com/risu729/pateat/commit/ab8fe7fea646ec61344b805f3818d72c506f484b))
* **login:** type a code into the number input the judge names ([#2433](https://github.com/risu729/pateat/issues/2433)) ([7214d06](https://github.com/risu729/pateat/commit/7214d062b4dfe0c76285f0a989c4e2e22e5f834e)), refs [#2422](https://github.com/risu729/pateat/issues/2422)
* **login:** type the username again after a reload during its fill ([#2405](https://github.com/risu729/pateat/issues/2405)) ([f384378](https://github.com/risu729/pateat/commit/f3843782fd2ab93ad642f7e09bd4960a937f218a)), refs [#2400](https://github.com/risu729/pateat/issues/2400)
* **passkeys:** refuse an automatic passkey upgrade before a login is confirmed ([#2440](https://github.com/risu729/pateat/issues/2440)) ([8aadffd](https://github.com/risu729/pateat/commit/8aadffdad51a6b5d97bed2a231dfd4ecb2f32d5d))
* **sync:** read a recipe page that holds a blocked entry recipe ([#2432](https://github.com/risu729/pateat/issues/2432)) ([ab92843](https://github.com/risu729/pateat/commit/ab928438350a09fbc0031a0276c5ab7a63398bd6))
* **vault:** read the managed vault less often during a login ([#2426](https://github.com/risu729/pateat/issues/2426)) ([#2439](https://github.com/risu729/pateat/issues/2439)) ([2402b5a](https://github.com/risu729/pateat/commit/2402b5ab76525d5695dc5f4202de99f799680cfc))

## [0.2.0](https://github.com/risu729/pateat/compare/v0.1.0...v0.2.0) (2026-12-25)


### Features

* **api:** raise the daily limits on model calls tenfold ([#2312](https://github.com/risu729/pateat/issues/2312)) ([b9caba3](https://github.com/risu729/pateat/commit/b9caba373cae128e5851345ea4cf1e07f5e3d261))
* **card:** say how many cards the card section leaves out and why ([#2270](https://github.com/risu729/pateat/issues/2270)) ([7af1e23](https://github.com/risu729/pateat/commit/7af1e23cb3717eec59a23c472701c91ba8ce1857))
* choose another account on a remembered account's card ([#2303](https://github.com/risu729/pateat/issues/2303)) ([ba8b161](https://github.com/risu729/pateat/commit/ba8b161b9031adf735e578b44a23ab952bf974fd))
* **details:** say how many cards a card detail's list leaves out and why ([#2260](https://github.com/risu729/pateat/issues/2260)) ([f86d3e7](https://github.com/risu729/pateat/commit/f86d3e79cd80681f5b13223c462ad3899c2e3ecd))
* **extension:** go on to the password when a passkey button leads to no request ([#2358](https://github.com/risu729/pateat/issues/2358)) ([71c2b7d](https://github.com/risu729/pateat/commit/71c2b7dffd60cab68c9cc3dd3809d4387609f4fb))
* **extension:** let the agent of a managed browser name the account ([#2315](https://github.com/risu729/pateat/issues/2315)) ([f488351](https://github.com/risu729/pateat/commit/f488351860a46d05bc0205d6b9813cf2dbdc3788))
* **extension:** open a sign-in link beside a login form for SSO ([#2319](https://github.com/risu729/pateat/issues/2319)) ([28a17e3](https://github.com/risu729/pateat/commit/28a17e31cd03e3bc261886097dab5b2e2e3cc9c8)), refs [#2262](https://github.com/risu729/pateat/issues/2262)
* **extension:** press a bank's on-screen keys when it cancels the keyboard ([#2300](https://github.com/risu729/pateat/issues/2300)) ([3c0a235](https://github.com/risu729/pateat/commit/3c0a2355336e396b3a98f82b7c946557e0a5f46d))
* **extension:** press a button as a site's sign-in entry ([#2368](https://github.com/risu729/pateat/issues/2368)) ([212a794](https://github.com/risu729/pateat/commit/212a794d42af1d550fd0a61b2c9b5f7f49dc604c))
* **extension:** press a control that opens the sign-in form in place ([#2379](https://github.com/risu729/pateat/issues/2379)) ([bc663f5](https://github.com/risu729/pateat/commit/bc663f5ece250abc566d28846897fd41a485667a)), refs [#2350](https://github.com/risu729/pateat/issues/2350)
* **extension:** press a page's passkey button before the password or a code ([#2330](https://github.com/risu729/pateat/issues/2330)) ([a8b6501](https://github.com/risu729/pateat/commit/a8b65013bd7919ed7a5d355d55f87920ffd5d4a8))
* **extension:** send a sign-in's code to its one address ([#2296](https://github.com/risu729/pateat/issues/2296)) ([2bb2ac8](https://github.com/risu729/pateat/commit/2bb2ac8a32a68fde0db5132bbd63077e401acaf7))
* **extension:** sign in through an identity provider in the managed build ([#2278](https://github.com/risu729/pateat/issues/2278)) ([c76556c](https://github.com/risu729/pateat/commit/c76556c9aeb178237e1b9e5a6b4e58dfaef16902)), refs [#2142](https://github.com/risu729/pateat/issues/2142)
* **extension:** skip a vault connection nobody is signed in to ([#2249](https://github.com/risu729/pateat/issues/2249)) ([27c05ac](https://github.com/risu729/pateat/commit/27c05ac1e20e40671d5d6336e58dc3116bc79f90))
* **extension:** start a login at a code page that opens directly ([#2283](https://github.com/risu729/pateat/issues/2283)) ([7934bc1](https://github.com/risu729/pateat/commit/7934bc19d130768fe5957dcc41ee1369b9367f9c))
* **extension:** type the code after the person chose where it goes ([#2302](https://github.com/risu729/pateat/issues/2302)) ([62bfc08](https://github.com/risu729/pateat/commit/62bfc0896ec3c704885071feabba2f779abdc77b))
* **fill:** accept a password the page encodes as its field is left ([#2269](https://github.com/risu729/pateat/issues/2269)) ([457ccee](https://github.com/risu729/pateat/commit/457ccee46c4b60eb5667463a3389fda6280123bf))
* **login:** ask before opening a sign-in link from another domain ([#2281](https://github.com/risu729/pateat/issues/2281)) ([6121a4d](https://github.com/risu729/pateat/commit/6121a4d94e964726e78e2154a1ae4d7646498f16))
* **login:** find the account a bracket SSO label names ([#2356](https://github.com/risu729/pateat/issues/2356)) ([7499f75](https://github.com/risu729/pateat/commit/7499f7528cc9d5d26a4f5383db684268c13d9b8a))
* **login:** keep helping after a failure the site shows ([#2332](https://github.com/risu729/pateat/issues/2332)) ([8ac6424](https://github.com/risu729/pateat/commit/8ac6424211fc0fcf1fdd2f5aaee6e3be9422be6a))
* **login:** log in without a saved default whose item is gone ([#2385](https://github.com/risu729/pateat/issues/2385)) ([4b0cef9](https://github.com/risu729/pateat/commit/4b0cef9c6aa0c60d2a591ba9531b5d20fd10590b)), refs [#2345](https://github.com/risu729/pateat/issues/2345)
* **login:** open a sign-in link from the site's operator without asking ([#2360](https://github.com/risu729/pateat/issues/2360)) ([5853802](https://github.com/risu729/pateat/commit/585380223aea49d212181309ee5117c4b4840ef0))
* **login:** start on a first page that asks for the username and only goes on ([#2380](https://github.com/risu729/pateat/issues/2380)) ([99e9a93](https://github.com/risu729/pateat/commit/99e9a932d7b76e160db895fc669afea5fdc33194))
* **login:** tell the person when the site answers with an HTTP error page ([#2373](https://github.com/risu729/pateat/issues/2373)) ([9de2231](https://github.com/risu729/pateat/commit/9de223146b3d0a5e48018ca7ca61c2c32db0e6e3))
* **login:** try an item's SSO methods in order when the page lacks one ([#2341](https://github.com/risu729/pateat/issues/2341)) ([658ba25](https://github.com/risu729/pateat/commit/658ba25205ab4b1c8fa4a2b66eab91b66161a4b4))
* **popup:** say that the sign-in form still showed after a password ([#2273](https://github.com/risu729/pateat/issues/2273)) ([65d3824](https://github.com/risu729/pateat/commit/65d3824f80ff1a41df631db54f2b6d7c1c7579f0)), refs [#1319](https://github.com/risu729/pateat/issues/1319)
* **popup:** say when the saved username is too long for the page ([#2231](https://github.com/risu729/pateat/issues/2231)) ([a722fa5](https://github.com/risu729/pateat/commit/a722fa51be53a0e985c612bdef476221ace3ebd6))
* type a mailed code with letters into unnamed one-character boxes ([#2339](https://github.com/risu729/pateat/issues/2339)) ([16bcd95](https://github.com/risu729/pateat/commit/16bcd95bd3080277e029914ec0991291a9b9ac25))
* **vault:** accept a Vaultwarden server for the managed browser's vault ([#2241](https://github.com/risu729/pateat/issues/2241)) ([a84737d](https://github.com/risu729/pateat/commit/a84737d0b22efbf38d462de2dd0e5646a144db01))


### Bug Fixes

* **api:** count every judge request toward a recipe's 20 a day ([#2271](https://github.com/risu729/pateat/issues/2271)) ([6286fe6](https://github.com/risu729/pateat/commit/6286fe69b211aa302d338c71eaaa4074252b339d)), refs [#1460](https://github.com/risu729/pateat/issues/1460)
* **api:** judge a login's page after a write of another layout ([#2275](https://github.com/risu729/pateat/issues/2275)) ([ada9a7d](https://github.com/risu729/pateat/commit/ada9a7d5847b4deeff692a0805440957f61d7e8d))
* **api:** let Claude decide a code source Clef gives a low probability ([#2259](https://github.com/risu729/pateat/issues/2259)) ([8593e01](https://github.com/risu729/pateat/commit/8593e0169825bfb990cf31faa63d1b58299d9731))
* **card:** take an input's text as shown when its fill, stroke or a sharp shadow draws it ([#2251](https://github.com/risu729/pateat/issues/2251)) ([43e8341](https://github.com/risu729/pateat/commit/43e83418634dfa957ac92dc912b4c76a0fe073d6))
* **confirm:** fill a verification page that opens while recipes sync ([#2287](https://github.com/risu729/pateat/issues/2287)) ([4f1a96c](https://github.com/risu729/pateat/commit/4f1a96c617477cf8caaea69f2e4e883fe1cc33be))
* **deps:** update ai sdk ([#2306](https://github.com/risu729/pateat/issues/2306)) ([4954d74](https://github.com/risu729/pateat/commit/4954d74cafad55cae62d7cdb888ad8c2decce5a4))
* **deps:** update dependency ai to v7.1.20 ([#2311](https://github.com/risu729/pateat/issues/2311)) ([374f9e1](https://github.com/risu729/pateat/commit/374f9e1b09cbe77452974594eb1b9c7bc6621ff6))
* **deps:** update dependency lucide-react to v1.96.0 ([#2239](https://github.com/risu729/pateat/issues/2239)) ([e34020d](https://github.com/risu729/pateat/commit/e34020dbaf9e4cdbf0751228e93fc1d606d315a2))
* **deps:** update recludat to v1.10.0 ([#2282](https://github.com/risu729/pateat/issues/2282)) ([fd8dccf](https://github.com/risu729/pateat/commit/fd8dccf6f38ade47bb1e458c6b1391aae82d63dc))
* **deps:** update recludat to v1.12.0 ([#2299](https://github.com/risu729/pateat/issues/2299)) ([b617664](https://github.com/risu729/pateat/commit/b617664c3870403c779948dd36c9529e4901a4a8))
* **deps:** update recludat to v1.12.1 ([#2304](https://github.com/risu729/pateat/issues/2304)) ([8713d9d](https://github.com/risu729/pateat/commit/8713d9d84a9c428b0051832ed4159247528f4a11))
* **deps:** update recludat to v1.12.2 ([#2305](https://github.com/risu729/pateat/issues/2305)) ([becb253](https://github.com/risu729/pateat/commit/becb253a9f1b85f9f04e3b87acbe9dbdc056669f))
* **deps:** update recludat to v1.12.3 ([#2307](https://github.com/risu729/pateat/issues/2307)) ([be5b875](https://github.com/risu729/pateat/commit/be5b875fc9c076f503c6420ca593fd19dc34f5a4))
* **deps:** update recludat to v1.13.0 ([#2314](https://github.com/risu729/pateat/issues/2314)) ([3a78ba2](https://github.com/risu729/pateat/commit/3a78ba2e937e3cae5795aeba91f9f661d3db1e7c))
* **deps:** update recludat to v1.17.0 ([#2318](https://github.com/risu729/pateat/issues/2318)) ([767f305](https://github.com/risu729/pateat/commit/767f3059168ed4be64a725be87036581cb13e9d7))
* **deps:** update recludat to v1.17.1 ([#2338](https://github.com/risu729/pateat/issues/2338)) ([381c5d2](https://github.com/risu729/pateat/commit/381c5d26d297eff91281b9170172f0ce01370454))
* **deps:** update recludat to v1.18.0 ([#2357](https://github.com/risu729/pateat/issues/2357)) ([c0d65d2](https://github.com/risu729/pateat/commit/c0d65d2444525dc0b0779e7785f4f3b33a9629d3))
* **deps:** update recludat to v1.3.0 ([#2189](https://github.com/risu729/pateat/issues/2189)) ([8512345](https://github.com/risu729/pateat/commit/8512345d942cac77445fd1b32a01dea887df120b))
* **deps:** update recludat to v1.4.0 ([#2246](https://github.com/risu729/pateat/issues/2246)) ([1600557](https://github.com/risu729/pateat/commit/1600557502b44f545117a2edd3a60fc87b910071))
* **deps:** update recludat to v1.4.1 ([#2254](https://github.com/risu729/pateat/issues/2254)) ([abbd137](https://github.com/risu729/pateat/commit/abbd137ac1378b7069def012cd2e568d4ba8867c))
* **deps:** update recludat to v1.5.0 ([#2258](https://github.com/risu729/pateat/issues/2258)) ([3ad98c7](https://github.com/risu729/pateat/commit/3ad98c70f34284ab5d1d0d955cba480e1b514ef0))
* **deps:** update recludat to v1.6.0 ([#2265](https://github.com/risu729/pateat/issues/2265)) ([01ec869](https://github.com/risu729/pateat/commit/01ec869e063f8dbaaef36c0b6bae79a0bd47689d))
* **deps:** update recludat to v1.7.0 ([#2272](https://github.com/risu729/pateat/issues/2272)) ([d8f282c](https://github.com/risu729/pateat/commit/d8f282c0b78caad9f659988d88621f96202a7acb))
* **deps:** update recludat to v1.8.0 ([#2277](https://github.com/risu729/pateat/issues/2277)) ([0a8d007](https://github.com/risu729/pateat/commit/0a8d007a075c8b28572649091cdb05b80b3eb90c))
* **extension:** classify a second password's page on an SSO item's site ([#2316](https://github.com/risu729/pateat/issues/2316)) ([1209419](https://github.com/risu729/pateat/commit/1209419046ede27a0c73e86e5f319039842222c0)), refs [#2262](https://github.com/risu729/pateat/issues/2262)
* **extension:** fill a login item's own details in the managed build ([#2284](https://github.com/risu729/pateat/issues/2284)) ([7a3e18e](https://github.com/risu729/pateat/commit/7a3e18e88608fdb654ec2619bdbbc91ee937235b)), refs [#2142](https://github.com/risu729/pateat/issues/2142)
* **extension:** generate recipes for new sites in the managed build ([#2280](https://github.com/risu729/pateat/issues/2280)) ([9a4b353](https://github.com/risu729/pateat/commit/9a4b353ea44504a6b01ce88f496a435c4386fbf2))
* **extension:** leave out an input its page cuts off in a box of no size ([#2250](https://github.com/risu729/pateat/issues/2250)) ([0f76504](https://github.com/risu729/pateat/commit/0f76504b99547ec30c4667efee2df1ae7f4cd813))
* **extension:** log why a vault connection could not be searched ([#2243](https://github.com/risu729/pateat/issues/2243)) ([282a975](https://github.com/risu729/pateat/commit/282a97512c7cab5c5df1347624cd3ee7027b7be0))
* **extension:** take a customer number in a number or tel input as a sign-in ([#2298](https://github.com/risu729/pateat/issues/2298)) ([46efe5a](https://github.com/risu729/pateat/commit/46efe5a48a3f8bc3a1a73239e9b4bcaeb24e3d40))
* **extension:** type a code into number inputs whose IDs change ([#2355](https://github.com/risu729/pateat/issues/2355)) ([1957978](https://github.com/risu729/pateat/commit/19579787a8dcfdc1aba9bc4cfc2ecef4db67b548)), refs [#2335](https://github.com/risu729/pateat/issues/2335)
* **extension:** wait for a code before a click that only goes on ([#2363](https://github.com/risu729/pateat/issues/2363)) ([5a39241](https://github.com/risu729/pateat/commit/5a392410d5a096e1ef76696b73ce30b12704216e)), refs [#2292](https://github.com/risu729/pateat/issues/2292)
* fill a second password's page as a verification on SSO-only items ([#2321](https://github.com/risu729/pateat/issues/2321)) ([4bdd029](https://github.com/risu729/pateat/commit/4bdd02946bc24cf1e20ab4f49593c181b0ce9868))
* **fill:** send the focus events of a move the page makes while unfocused ([#2263](https://github.com/risu729/pateat/issues/2263)) ([2b34047](https://github.com/risu729/pateat/commit/2b3404731231a544b8d7fd8b738a76d1cc3156ef))
* learn a passkey page that shows the account in a read-only field ([#2328](https://github.com/risu729/pateat/issues/2328)) ([a5849c6](https://github.com/risu729/pateat/commit/a5849c6aa1c0e02b22c1a38e4655b999140e5222)), refs [#2261](https://github.com/risu729/pateat/issues/2261)
* learn a sent code split over four inputs that share an ID ([#2268](https://github.com/risu729/pateat/issues/2268)) ([2be377f](https://github.com/risu729/pateat/commit/2be377f8a4218db1d88c447eaafa965736dfd27d))
* **login:** do not take a one-time code page as signed in by its marker ([#2276](https://github.com/risu729/pateat/issues/2276)) ([16d1e63](https://github.com/risu729/pateat/commit/16d1e63c04e420946e31bcd28e77c6a4289e5b21))
* **login:** end a login when the person types into a sent code ([#2234](https://github.com/risu729/pateat/issues/2234)) ([9c5a1c3](https://github.com/risu729/pateat/commit/9c5a1c375aea1cfdf9a430d5ac56425d996c84d6))
* **login:** keep a sent login waiting when the site refuses the browser ([#2322](https://github.com/risu729/pateat/issues/2322)) ([96fafa8](https://github.com/risu729/pateat/commit/96fafa893e9a866d785e381e43a58d6e2c1ea902)), refs [#2049](https://github.com/risu729/pateat/issues/2049)
* **login:** let a login in a frame start again in place as in the tab's page ([#2240](https://github.com/risu729/pateat/issues/2240)) ([50f66bb](https://github.com/risu729/pateat/commit/50f66bbc01b5e0b3f42304e27049dcd5bf0edfbf))
* **login:** press a provider link that runs a script ([#2359](https://github.com/risu729/pateat/issues/2359)) ([0f9d44f](https://github.com/risu729/pateat/commit/0f9d44f68d276a36bb2fe9ffa860fc82ff85b9e1))
* **login:** read a frame's current URL and ask only for a usable account ([#2340](https://github.com/risu729/pateat/issues/2340)) ([2d7cd43](https://github.com/risu729/pateat/commit/2d7cd433a0327dc6ff770b854e063940c5aebbce))
* **login:** read a sentence far from the code's field that says it was sent ([#2376](https://github.com/risu729/pateat/issues/2376)) ([a4e8d07](https://github.com/risu729/pateat/commit/a4e8d0770f04820774f058d015df25cc241a6d3b))
* **login:** read the page that says a sign-in link was sent ([#2279](https://github.com/risu729/pateat/issues/2279)) ([fd8a648](https://github.com/risu729/pateat/commit/fd8a648a78f9fb70a90273351422a3d34b0fcc33))
* **login:** read the sentence that says a code was sent beside other elements ([#2377](https://github.com/risu729/pateat/issues/2377)) ([8303f15](https://github.com/risu729/pateat/commit/8303f15c7b1c17e7c3d95000ac2652128a22feed)), refs [#2337](https://github.com/risu729/pateat/issues/2337)
* **login:** say that the saved item is missing, not that the vault is locked ([#2375](https://github.com/risu729/pateat/issues/2375)) ([88bb597](https://github.com/risu729/pateat/commit/88bb5979070f5443b073bcebaafb7efb2cf7c86a))
* **login:** start the login of a passkey picked for an item with SSO ([#2369](https://github.com/risu729/pateat/issues/2369)) ([49932e2](https://github.com/risu729/pateat/commit/49932e274b2af70b01efa88c271046e566eb8f3f))
* **login:** tell a code's input from the sign-in field with the same ID ([#2381](https://github.com/risu729/pateat/issues/2381)) ([4e15e56](https://github.com/risu729/pateat/commit/4e15e56662d4a922bc0268f3581c2adf0ae9eecd))
* **login:** wait for an IdP page to render its sign-in form ([#2354](https://github.com/risu729/pateat/issues/2354)) ([f02aad9](https://github.com/risu729/pateat/commit/f02aad99516459e50173f0fc3cc8ac457ba38f97)), refs [#2262](https://github.com/risu729/pateat/issues/2262)
* offer no authenticator code where a page says its code was sent ([#2291](https://github.com/risu729/pateat/issues/2291)) ([b23426d](https://github.com/risu729/pateat/commit/b23426d8444fd6b8b8dbc4fa50c3c6754d703695))
* type the code of a site's first login that sends one ([#2331](https://github.com/risu729/pateat/issues/2331)) ([5e42d5d](https://github.com/risu729/pateat/commit/5e42d5d5f78cf1e1b89421f741f27d2d2678e3a5))
* **vault:** sign in to V2 accounts on Vaultwarden 1.38.0 ([#2242](https://github.com/risu729/pateat/issues/2242)) ([f0a7296](https://github.com/risu729/pateat/commit/f0a7296896c60320a5a994834a253cc06f823cd0))

## 0.1.0 (2026-12-24)


### Features

* **api:** hold codes sent to the person for one waiting login ([#1994](https://github.com/risu729/pateat/issues/1994)) ([6ff7e30](https://github.com/risu729/pateat/commit/6ff7e30b9bc68487605031e1ec98736676dde443))
* **api:** take codes and links that fumi offers (ADR 0092 delivery 5) ([#2007](https://github.com/risu729/pateat/issues/2007)) ([e546c60](https://github.com/risu729/pateat/commit/e546c6086e0173b868088caa8b93fc10a306db81))
* **card:** name which CSS makes a card input transparent, and how a page rejected a fill ([#2225](https://github.com/risu729/pateat/issues/2225)) ([34da739](https://github.com/risu729/pateat/commit/34da73905f80c2f61b7a5c3cecf5aa15e6d51ce9))
* check every enabled Recludat connection before a managed choice ([#2191](https://github.com/risu729/pateat/issues/2191)) ([9954f2d](https://github.com/risu729/pateat/commit/9954f2df426bee4a2ad89ad68bb54ce793a0c9ed))
* **confirm:** fill a verification page automatically when one account matches ([#1981](https://github.com/risu729/pateat/issues/1981)) ([5ca5ca0](https://github.com/risu729/pateat/commit/5ca5ca07e220545141cf9d87fec3333533370c4d)), refs [#1666](https://github.com/risu729/pateat/issues/1666)
* **extension:** add a managed Recludat credential backend ([#2155](https://github.com/risu729/pateat/issues/2155)) ([c109752](https://github.com/risu729/pateat/commit/c1097523dc5d04b36970f1e31b221ae510659972))
* **extension:** answer a named conditional passkey request right after the person's sign-in step ([#1702](https://github.com/risu729/pateat/issues/1702)) ([f67d274](https://github.com/risu729/pateat/commit/f67d2749991a3d3ed0aa46f2294bba2bbabf32ab))
* **extension:** ask the browser's host for the managed vault ([#2214](https://github.com/risu729/pateat/issues/2214)) ([244e512](https://github.com/risu729/pateat/commit/244e512bb91000b6cbbe6a70dd3af53c8476ae73))
* **extension:** build Pateat for the managed browser ([#2220](https://github.com/risu729/pateat/issues/2220)) ([9175a83](https://github.com/risu729/pateat/commit/9175a83dd708d66544e4fecabe09f9f04935fe9c))
* **extension:** choose a passkey's account by a moved login and the page's account ([#1693](https://github.com/risu729/pateat/issues/1693)) ([960e83d](https://github.com/risu729/pateat/commit/960e83d8bc464c3c69cefca0a72c7f3cf30344aa))
* **extension:** choose the vault field the popup's Fill puts into a verification page ([#1787](https://github.com/risu729/pateat/issues/1787)) ([c73f511](https://github.com/risu729/pateat/commit/c73f511af322fc74a41890b20bd2a3f7740838c6))
* **extension:** count a masked account number as the account a verification page shows ([#1790](https://github.com/risu729/pateat/issues/1790)) ([f9ab449](https://github.com/risu729/pateat/commit/f9ab4491a10ee4ebeb5bfbad99db284bd5b7c22c))
* **extension:** default cards for a site and for all sites ([#2028](https://github.com/risu729/pateat/issues/2028)) ([d91d4bf](https://github.com/risu729/pateat/commit/d91d4bffc10b10a1bb4c7a1602252495fd70172c))
* **extension:** describe card frames inside a frame of the page's site ([#2106](https://github.com/risu729/pateat/issues/2106)) ([f252d2a](https://github.com/risu729/pateat/commit/f252d2aee9a382b3b0a5c102f052786928010920))
* **extension:** describe payment pages and their frames for the card judgement ([#2008](https://github.com/risu729/pateat/issues/2008)) ([e8eab46](https://github.com/risu729/pateat/commit/e8eab46ef41ff689f2dd5a0f4a12834cd268bccd))
* **extension:** fill a verification page from the popup with a picked account ([#1691](https://github.com/risu729/pateat/issues/1691)) ([8bfcf3e](https://github.com/risu729/pateat/commit/8bfcf3e0f78d1c0fa43847a5caaaaa49f132f953))
* **extension:** fill a verification page that shows one matching account's username ([#1788](https://github.com/risu729/pateat/issues/1788)) ([8256845](https://github.com/risu729/pateat/commit/8256845b0cad561620e3633c425b919d0e31f6b6))
* **extension:** fill card details from the popup on payment forms ([#2019](https://github.com/risu729/pateat/issues/2019)) ([1f97a43](https://github.com/risu729/pateat/commit/1f97a43b78eb13a0f21ba86029ded8d47d3b93b8))
* **extension:** fill chosen characters of a secret (ADR 0091) ([#1965](https://github.com/risu729/pateat/issues/1965)) ([9220065](https://github.com/risu729/pateat/commit/9220065ed7fc38b26dc00762bfc2482e37c24e69))
* **extension:** hide Log in now while the popup shows the account choice ([#1756](https://github.com/risu729/pateat/issues/1756)) ([f18b853](https://github.com/risu729/pateat/commit/f18b8535e6a2d803fc247765c1097588cc3cec1c))
* **extension:** keyboard shortcut that fills a card ([#2034](https://github.com/risu729/pateat/issues/2034)) ([89ae74a](https://github.com/risu729/pateat/commit/89ae74a63c28e65904ecbef75f0b1a6013dd7b23))
* **extension:** let a mailed-code site log in again after a logout ([#2162](https://github.com/risu729/pateat/issues/2162)) ([b26de2a](https://github.com/risu729/pateat/commit/b26de2a26ddea58f40e7cbb077378a48b6cd5fcb))
* **extension:** log which input and check stopped a card fill ([#2121](https://github.com/risu729/pateat/issues/2121)) ([3a1d441](https://github.com/risu729/pateat/commit/3a1d441f25ae325945bfed65dbf59d133c83b726))
* **extension:** log why a card frame was not judged ([#2102](https://github.com/risu729/pateat/issues/2102)) ([826f619](https://github.com/risu729/pateat/commit/826f619cb0d1c3f023ccdf8aa3d845df45fec841))
* **extension:** name every Sites item by its username and add Remove default ([#1749](https://github.com/risu729/pateat/issues/1749)) ([7659958](https://github.com/risu729/pateat/commit/76599589c573d7ee20b0a919145884cc54c020d1))
* **extension:** press a button left under a CAPTCHA once it passed by itself ([#2128](https://github.com/risu729/pateat/issues/2128)) ([26bc4e6](https://github.com/risu729/pateat/commit/26bc4e66f5405eaa5fc0fc970f053956930f38c8))
* **extension:** press click layers named by the text laid over them ([#1855](https://github.com/risu729/pateat/issues/1855)) ([3770253](https://github.com/risu729/pateat/commit/3770253b06a1b4ee36fd1b7c5650186f27e896da))
* **extension:** read a birth date or phone number only from the person's own items ([#1751](https://github.com/risu729/pateat/issues/1751)) ([dc5a88b](https://github.com/risu729/pateat/commit/dc5a88b615545a6b8415d5dd9a7d5467270f339c))
* **extension:** read card frames with Pateat's own checks when the browser cannot confirm them visible ([#2137](https://github.com/risu729/pateat/issues/2137)) ([2ab37ac](https://github.com/risu729/pateat/commit/2ab37acd07a65a9397e731e5f6265723a16d3ddc))
* **extension:** run logins on several managed vault connections ([#2209](https://github.com/risu729/pateat/issues/2209)) ([3762f54](https://github.com/risu729/pateat/commit/3762f547b93b1061ea2057d923f008a80f815a11))
* **extension:** send payment pages for the card judgement and keep the results ([#2013](https://github.com/risu729/pateat/issues/2013)) ([128829c](https://github.com/risu729/pateat/commit/128829c13b698af8902bac3f0fa2a063873df215))
* **extension:** send signedIn true for automatic confirmation generation ([#1769](https://github.com/risu729/pateat/issues/1769)) ([7889d83](https://github.com/risu729/pateat/commit/7889d832109c948e36e99e459de5176c305208a7))
* **extension:** show a code wait in the badge and popup (ADR 0092 delivery 7) ([#2018](https://github.com/risu729/pateat/issues/2018)) ([1b40e69](https://github.com/risu729/pateat/commit/1b40e69a6c19f5ceddad7a0de84332e3d105e294))
* **extension:** sign passkeys in the managed browser ([#2221](https://github.com/risu729/pateat/issues/2221)) ([f922f33](https://github.com/risu729/pateat/commit/f922f337b04abeb3a81623e1a386e20d7c2b679c))
* **extension:** start a login at a passkey handler shown alone ([#2132](https://github.com/risu729/pateat/issues/2132)) ([2e5c783](https://github.com/risu729/pateat/commit/2e5c783748816afb4f1a9d0a931f996f83712bf7))
* **extension:** start a login that ended at a challenge again in its tab, once ([#2131](https://github.com/risu729/pateat/issues/2131)) ([6d105c7](https://github.com/risu729/pateat/commit/6d105c7cf164bda85143f243184a64dbdcdc588e))
* **extension:** type codes sent to the person on sent-code pages (ADR 0092 delivery 6) ([#2015](https://github.com/risu729/pateat/issues/2015)) ([5b0f87a](https://github.com/risu729/pateat/commit/5b0f87af6397e7253a50aac961676639545e2c0c))
* **extension:** wait for a code or link sent to the person ([#1995](https://github.com/risu729/pateat/issues/1995)) ([41e144a](https://github.com/risu729/pateat/commit/41e144a76de569ca0a49edc148db956ce8acbe55))
* **generation:** judge up to 100 card forms a day ([#2033](https://github.com/risu729/pateat/issues/2033)) ([0f90f5b](https://github.com/risu729/pateat/commit/0f90f5bf348f863108f0fd9c40871ac01bc13039))
* **inference:** fill only the current password on account forms ([#1725](https://github.com/risu729/pateat/issues/1725)) ([ca75165](https://github.com/risu729/pateat/commit/ca751653a4ff95e0ffa69ff8ee5d7ca5370b340a))
* **inference:** judge card inputs on payment pages ([#2005](https://github.com/risu729/pateat/issues/2005)) ([bb81059](https://github.com/risu729/pateat/commit/bb81059bb7e62e3309f59aa3eae4a769d54bb421))
* learn senders of codes sent to the person (ADR 0092 delivery 4) ([#2004](https://github.com/risu729/pateat/issues/2004)) ([3de5d76](https://github.com/risu729/pateat/commit/3de5d76aa3afb22fa37aae5bb626ea0872b9f4a9))
* let managed browsers use the service ([#2219](https://github.com/risu729/pateat/issues/2219)) ([adbbd74](https://github.com/risu729/pateat/commit/adbbd74410f96e15fb462df2ade86611061d3818))
* **login:** complete unconfirmed on a page of click layers after the sign-in form is gone ([#1859](https://github.com/risu729/pateat/issues/1859)) ([65355de](https://github.com/risu729/pateat/commit/65355de8ef9f08e51202729e8f16864fe4444986))
* **login:** learn a start page's passkey button as a handler ([#2170](https://github.com/risu729/pateat/issues/2170)) ([ccd4a0f](https://github.com/risu729/pateat/commit/ccd4a0fad0ff982e4c6016df97fac8edd2e16c1b))
* **login:** let the sent route log in in a background tab ([#2108](https://github.com/risu729/pateat/issues/2108)) ([8eaa55e](https://github.com/risu729/pateat/commit/8eaa55e1cc054aa7acd4778f0c1e442111822e2d))
* **login:** stop a hand-off login after its identifier ([#1864](https://github.com/risu729/pateat/issues/1864)) ([5f8c245](https://github.com/risu729/pateat/commit/5f8c245458df2bf5c0a69a5fbede6c1454306fac)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** type an SSO item's username on an identifier page before its IdP ([#1865](https://github.com/risu729/pateat/issues/1865)) ([4f7620a](https://github.com/risu729/pateat/commit/4f7620a5cd2a12011c33f8f56668dfe9be1b6f9d)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* package a managed extension with a fresh Chrome signing key ([#2183](https://github.com/risu729/pateat/issues/2183)) ([b8eaeed](https://github.com/risu729/pateat/commit/b8eaeedb467585664f2e7c77fb84ec733ee83170))
* record which sign-in method a login used and warn when it passed over a passkey ([#1703](https://github.com/risu729/pateat/issues/1703)) ([0fd5655](https://github.com/risu729/pateat/commit/0fd5655c13410c5f66b48855f1b00e69188e858a))
* reuse checked Recludat catalogs within a managed session ([#2185](https://github.com/risu729/pateat/issues/2185)) ([2073143](https://github.com/risu729/pateat/commit/2073143c1c6584ca9f06422784a550671cd21ccb))
* sign in with a code or link sent by email when an item has no password (ADR 0092 delivery 8) ([#2021](https://github.com/risu729/pateat/issues/2021)) ([e8ed78b](https://github.com/risu729/pateat/commit/e8ed78b8244bb6c7c2ff1fbb159594902bc0a63b))
* start a recipe on another path that shows the same sign-in form ([#1740](https://github.com/risu729/pateat/issues/1740)) ([1f89210](https://github.com/risu729/pateat/commit/1f892101000d502473122a30e8f8eb4b8d7f84e9))
* type codes with letters and learn the words that name a site (ADR 0092) ([#2025](https://github.com/risu729/pateat/issues/2025)) ([cb53546](https://github.com/risu729/pateat/commit/cb535465a24cb585ebd41fbe1fc64e5b1f528815))


### Bug Fixes

* **card:** keep the roles of frames that share a key when all were judged alike ([#2207](https://github.com/risu729/pateat/issues/2207)) ([992a2b8](https://github.com/risu729/pateat/commit/992a2b82868077847e8182d54da0c5a589274718))
* **card:** let a payment page's frames each hold a part of the expiry date ([#2163](https://github.com/risu729/pateat/issues/2163)) ([9bbe4de](https://github.com/risu729/pateat/commit/9bbe4de72586c16039f3d28292c8a521857d379d))
* **card:** take Rakuten's lone expiry month and year inputs ([#2169](https://github.com/risu729/pateat/issues/2169)) ([6af0625](https://github.com/risu729/pateat/commit/6af0625097e058bf14edd14d42f03ac9788fd209))
* **deps:** update ai sdk ([#1722](https://github.com/risu729/pateat/issues/1722)) ([54d542a](https://github.com/risu729/pateat/commit/54d542ae81ffea28350549914d1db37314297744))
* **deps:** update ai sdk ([#1767](https://github.com/risu729/pateat/issues/1767)) ([5b70e75](https://github.com/risu729/pateat/commit/5b70e75015af7ad033d309bb5720a7a27a58a1c4))
* **deps:** update ai sdk ([#1840](https://github.com/risu729/pateat/issues/1840)) ([c8a938a](https://github.com/risu729/pateat/commit/c8a938a46cac6171ce27b17cb21a9ab562cf57c2))
* **deps:** update ai sdk ([#1843](https://github.com/risu729/pateat/issues/1843)) ([c3d703e](https://github.com/risu729/pateat/commit/c3d703e2edb5f0286c53998abc4d431f7b2059ab))
* **deps:** update ai sdk ([#1872](https://github.com/risu729/pateat/issues/1872)) ([2ef2f33](https://github.com/risu729/pateat/commit/2ef2f3338a60cda806e8063544a021cca51202b5))
* **deps:** update ai sdk ([#1890](https://github.com/risu729/pateat/issues/1890)) ([daa618f](https://github.com/risu729/pateat/commit/daa618f169ea7b70601623441b27d92070c87b85))
* **deps:** update ai sdk ([#1908](https://github.com/risu729/pateat/issues/1908)) ([934972f](https://github.com/risu729/pateat/commit/934972f9da11bf56af87e4cf9197189e7205d7ec))
* **deps:** update ai sdk ([#1926](https://github.com/risu729/pateat/issues/1926)) ([0351d72](https://github.com/risu729/pateat/commit/0351d72caa23dc60e556c7bc7c5df1ad636bff6d))
* **deps:** update ai sdk ([#1935](https://github.com/risu729/pateat/issues/1935)) ([5f45265](https://github.com/risu729/pateat/commit/5f45265a856d98b08ed1dab6b16f0c6581e9a1b0))
* **deps:** update ai sdk ([#1968](https://github.com/risu729/pateat/issues/1968)) ([e4d7ea5](https://github.com/risu729/pateat/commit/e4d7ea5805d0438c951bb3ad45202bedbdc658bb))
* **deps:** update ai sdk ([#1975](https://github.com/risu729/pateat/issues/1975)) ([7d74a98](https://github.com/risu729/pateat/commit/7d74a98a46f1994c947c67cf36a0eb0683885869))
* **deps:** update ai sdk ([#1985](https://github.com/risu729/pateat/issues/1985)) ([e3531b7](https://github.com/risu729/pateat/commit/e3531b711db5fddab0653a80ab4ed764a887c016))
* **deps:** update ai sdk ([#2050](https://github.com/risu729/pateat/issues/2050)) ([e5fb8cb](https://github.com/risu729/pateat/commit/e5fb8cbe722beef6743c4453eae6067bf479face))
* **deps:** update ai sdk ([#2076](https://github.com/risu729/pateat/issues/2076)) ([c47d6e2](https://github.com/risu729/pateat/commit/c47d6e2d0b4253eaa7f0ffe8d53114975cec828d))
* **deps:** update ai sdk ([#2082](https://github.com/risu729/pateat/issues/2082)) ([66a98bd](https://github.com/risu729/pateat/commit/66a98bdd3f76e3451676e54b7294a5ac9b0f76ff))
* **deps:** update ai sdk ([#2091](https://github.com/risu729/pateat/issues/2091)) ([4cb83dc](https://github.com/risu729/pateat/commit/4cb83dc122699dabc7fcc693bbd4e489e4b235dc))
* **deps:** update ai sdk ([#2195](https://github.com/risu729/pateat/issues/2195)) ([7c45503](https://github.com/risu729/pateat/commit/7c45503daf610ee0afcb23e9d8bb0ecccd071525))
* **deps:** update ai sdk ([#2201](https://github.com/risu729/pateat/issues/2201)) ([9758425](https://github.com/risu729/pateat/commit/9758425b4e52b162f726ef0cae3250fc9a3c0f20))
* **deps:** update dependency @ai-sdk/anthropic to v4.0.108 ([#1830](https://github.com/risu729/pateat/issues/1830)) ([e6a602b](https://github.com/risu729/pateat/commit/e6a602b0e8c579f239b296a0ac851fa30fe5e761))
* **deps:** update dependency @base-ui/react to v1.10.0 ([#2127](https://github.com/risu729/pateat/issues/2127)) ([10ea2fb](https://github.com/risu729/pateat/commit/10ea2fbce90ddb54300b63c270c7e5f90c1e499e))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1244 ([#1694](https://github.com/risu729/pateat/issues/1694)) ([cef4fc4](https://github.com/risu729/pateat/commit/cef4fc4a0cdd0ee5e3d49544b350a9e3d240d6da))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1245 ([#1727](https://github.com/risu729/pateat/issues/1727)) ([602ef49](https://github.com/risu729/pateat/commit/602ef49ea324bb0a23c7e729cb6d6a661f73ded4))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1246 ([#1746](https://github.com/risu729/pateat/issues/1746)) ([b94e442](https://github.com/risu729/pateat/commit/b94e44242cb6e6b028d1c956c9175676119ce5fe))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1247 ([#1747](https://github.com/risu729/pateat/issues/1747)) ([cb1a5b2](https://github.com/risu729/pateat/commit/cb1a5b245e39e8ae748672f76657c9f50eadde13))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1248 ([#1771](https://github.com/risu729/pateat/issues/1771)) ([ae0b65b](https://github.com/risu729/pateat/commit/ae0b65b0331a0ef1049e188ab23a79cdfabe8534))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1250 ([#1804](https://github.com/risu729/pateat/issues/1804)) ([bfb4cc8](https://github.com/risu729/pateat/commit/bfb4cc8eae5dec5c1d4f524c3e0f3c2325eb77ea))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1252 ([#1810](https://github.com/risu729/pateat/issues/1810)) ([d9ba24d](https://github.com/risu729/pateat/commit/d9ba24d982d256be95e9fd9e7aa7971952313edb))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1253 ([#1820](https://github.com/risu729/pateat/issues/1820)) ([65db0aa](https://github.com/risu729/pateat/commit/65db0aa1308bfa8b8325d834d7ef4eda3aed8909))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1258 ([#1826](https://github.com/risu729/pateat/issues/1826)) ([12b3ddb](https://github.com/risu729/pateat/commit/12b3ddbc4b6763275032617ab28def7d5b9bab60))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1259 ([#1831](https://github.com/risu729/pateat/issues/1831)) ([1acee21](https://github.com/risu729/pateat/commit/1acee2183ffcaad8d11043865aaf395d67a105a3))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1260 ([#1841](https://github.com/risu729/pateat/issues/1841)) ([3234a3c](https://github.com/risu729/pateat/commit/3234a3c08c369826a26142a4aeabe7a03a90eead))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1261 ([#1846](https://github.com/risu729/pateat/issues/1846)) ([029c4c9](https://github.com/risu729/pateat/commit/029c4c915334cd201cd7f7caac584d71e3a7aade))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1263 ([#1848](https://github.com/risu729/pateat/issues/1848)) ([9800990](https://github.com/risu729/pateat/commit/9800990f9c61285b2f81525d801d3333390e0b6e))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1264 ([#1853](https://github.com/risu729/pateat/issues/1853)) ([c7f0e8f](https://github.com/risu729/pateat/commit/c7f0e8f565736b784e76839c9fd8c119141d8518))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1265 ([#1856](https://github.com/risu729/pateat/issues/1856)) ([223025c](https://github.com/risu729/pateat/commit/223025c6e4a6ef44342b19026df3dc5740505edd))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1266 ([#1866](https://github.com/risu729/pateat/issues/1866)) ([b3b4a6d](https://github.com/risu729/pateat/commit/b3b4a6d34db70ea8199299b44f957a8fdd45226c))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1267 ([#1871](https://github.com/risu729/pateat/issues/1871)) ([0b7651b](https://github.com/risu729/pateat/commit/0b7651b2a3093f5abef0b7d07a8cd3df425e9c82))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1270 ([#1895](https://github.com/risu729/pateat/issues/1895)) ([5af7e62](https://github.com/risu729/pateat/commit/5af7e62dcba5705ca057c54a3d3e39f9e9068cc2))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1274 ([#1899](https://github.com/risu729/pateat/issues/1899)) ([efbaae9](https://github.com/risu729/pateat/commit/efbaae94ea9fb8cf2e59dd016f647f3f6a7d30ac))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1280 ([#1909](https://github.com/risu729/pateat/issues/1909)) ([194c348](https://github.com/risu729/pateat/commit/194c348331070872f30f9987024b01589b637d13))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1281 ([#1913](https://github.com/risu729/pateat/issues/1913)) ([2dd20b2](https://github.com/risu729/pateat/commit/2dd20b2995b58825aada54f038f388eef7466f94))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1286 ([#1917](https://github.com/risu729/pateat/issues/1917)) ([1e93ea4](https://github.com/risu729/pateat/commit/1e93ea472df0511a9371daa0b6f57671487f873b))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1288 ([#1921](https://github.com/risu729/pateat/issues/1921)) ([329845a](https://github.com/risu729/pateat/commit/329845a716e01c4fdd1a571396fed2af85eec4fa))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1291 ([#1924](https://github.com/risu729/pateat/issues/1924)) ([eec23e4](https://github.com/risu729/pateat/commit/eec23e44ff8761a0ebfb99d95e3b63ff3d025f41))
* **deps:** update dependency @bitwarden/sdk-internal to v0.2.0-main.1293 ([#1933](https://github.com/risu729/pateat/issues/1933)) ([55c12a8](https://github.com/risu729/pateat/commit/55c12a8cd1980d64fe666e862931e4dc7d483bb4))
* **deps:** update dependency @hono/standard-validator to v0.4.2 ([#2083](https://github.com/risu729/pateat/issues/2083)) ([3c00a84](https://github.com/risu729/pateat/commit/3c00a84366bdadd7cb5d62dd7d5b4f435f776346))
* **deps:** update dependency @hono/standard-validator to v0.4.3 ([#2197](https://github.com/risu729/pateat/issues/2197)) ([7a1751a](https://github.com/risu729/pateat/commit/7a1751ad436c967237dc9ede6d2d2f500420ea17))
* **deps:** update dependency @noble/curves to v2.5.0 ([#1948](https://github.com/risu729/pateat/issues/1948)) ([421e1f9](https://github.com/risu729/pateat/commit/421e1f95f2f7d772c66dbe5e37395451ac583f78))
* **deps:** update dependency @noble/curves to v2.5.1 ([#2116](https://github.com/risu729/pateat/issues/2116)) ([c1c3510](https://github.com/risu729/pateat/commit/c1c35109f1a850664ab184f1f08d8ca495934f3b))
* **deps:** update dependency @noble/curves to v2.5.2 ([#2205](https://github.com/risu729/pateat/issues/2205)) ([1554d94](https://github.com/risu729/pateat/commit/1554d94bf0c898b5f190827b43fda8bdcda82ab7))
* **deps:** update dependency @tanstack/react-form to v1.33.6 ([#1849](https://github.com/risu729/pateat/issues/1849)) ([30c7059](https://github.com/risu729/pateat/commit/30c705956d0dc2496e0717ae0f592155a446bdc3))
* **deps:** update dependency @tanstack/react-query to v5.107.2 ([#1715](https://github.com/risu729/pateat/issues/1715)) ([3c8035e](https://github.com/risu729/pateat/commit/3c8035ed696450f286bbbff82d5cc05dfd1cb41a))
* **deps:** update dependency @tanstack/react-query to v5.108.0 ([#1719](https://github.com/risu729/pateat/issues/1719)) ([e25c476](https://github.com/risu729/pateat/commit/e25c476477b72f17e32745573f52901aba9cc358))
* **deps:** update dependency @tanstack/react-query to v5.108.1 ([#1744](https://github.com/risu729/pateat/issues/1744)) ([942f972](https://github.com/risu729/pateat/commit/942f9729a2920c3fc673ed4f7cd3dd9897d8439b))
* **deps:** update dependency @tanstack/react-query to v5.108.2 ([#1768](https://github.com/risu729/pateat/issues/1768)) ([f8b3586](https://github.com/risu729/pateat/commit/f8b3586234e07b543811131d15a1244b6f1f69fe))
* **deps:** update dependency @tanstack/react-query to v5.108.3 ([#1800](https://github.com/risu729/pateat/issues/1800)) ([06fb050](https://github.com/risu729/pateat/commit/06fb050d997a3c1bdef56bb3d0df2d2010a155d6))
* **deps:** update dependency @tanstack/react-query to v5.108.4 ([#1811](https://github.com/risu729/pateat/issues/1811)) ([08051d8](https://github.com/risu729/pateat/commit/08051d8418b23cab1a41ed2a01804607ab539231))
* **deps:** update dependency @tanstack/react-query to v5.108.5 ([#1937](https://github.com/risu729/pateat/issues/1937)) ([a6ef6fc](https://github.com/risu729/pateat/commit/a6ef6fcaa3ca25e1516c6b67ea5deb8559b3ce7a))
* **deps:** update dependency @tanstack/react-query to v5.108.6 ([#1943](https://github.com/risu729/pateat/issues/1943)) ([510444c](https://github.com/risu729/pateat/commit/510444c646b80ffd8ef0b48b10cbf03b7b6d8e29))
* **deps:** update dependency @tanstack/react-query to v5.108.7 ([#1960](https://github.com/risu729/pateat/issues/1960)) ([08bc4b1](https://github.com/risu729/pateat/commit/08bc4b12221b2f6adbe167fc5e8b42150147b687))
* **deps:** update dependency @tanstack/react-query to v5.108.8 ([#2094](https://github.com/risu729/pateat/issues/2094)) ([76f92ef](https://github.com/risu729/pateat/commit/76f92ef49faa17856361b71939d411a4d398ea28))
* **deps:** update dependency @tanstack/react-query to v5.108.9 ([#2141](https://github.com/risu729/pateat/issues/2141)) ([32717ab](https://github.com/risu729/pateat/commit/32717ab68b4f1ad257adb4c33b56ca591867fa98))
* **deps:** update dependency @valibot/to-json-schema to v1.8.1 ([#1928](https://github.com/risu729/pateat/issues/1928)) ([465aab8](https://github.com/risu729/pateat/commit/465aab80da44185cf4927ff1c3d488664bcfef2c))
* **deps:** update dependency @webext-core/messaging to v4.0.2 ([#1786](https://github.com/risu729/pateat/issues/1786)) ([c6f4390](https://github.com/risu729/pateat/commit/c6f4390edfef0134bc59b338ce080a4794c08da7))
* **deps:** update dependency ai to v7.0.177 ([#1734](https://github.com/risu729/pateat/issues/1734)) ([8ee464d](https://github.com/risu729/pateat/commit/8ee464db48f17fdb01f93007cd12cf03aa32ebd0))
* **deps:** update dependency ai to v7.0.179 ([#1781](https://github.com/risu729/pateat/issues/1781)) ([72ecd6d](https://github.com/risu729/pateat/commit/72ecd6db511334acfb41d5b725d3089e9fd8931f))
* **deps:** update dependency ai to v7.0.181 ([#1812](https://github.com/risu729/pateat/issues/1812)) ([ccf5e10](https://github.com/risu729/pateat/commit/ccf5e10f7ae95548ff46d4bb6497dea2fd084dc1))
* **deps:** update dependency ai to v7.0.186 ([#1900](https://github.com/risu729/pateat/issues/1900)) ([71d92f8](https://github.com/risu729/pateat/commit/71d92f8fbe806ca15b6c2a5113cbc06d2351a60d))
* **deps:** update dependency ai to v7.0.188 ([#1918](https://github.com/risu729/pateat/issues/1918)) ([55b5cce](https://github.com/risu729/pateat/commit/55b5cced94571106cde40f5856e41dbbd23a76f3))
* **deps:** update dependency ai to v7.1.18 ([#2218](https://github.com/risu729/pateat/issues/2218)) ([ecd3095](https://github.com/risu729/pateat/commit/ecd309527de401b15905c8cfc783c52352876c9f))
* **deps:** update dependency ai to v7.1.9 ([#2088](https://github.com/risu729/pateat/issues/2088)) ([308e9ef](https://github.com/risu729/pateat/commit/308e9ef13d2e0179a7e9683a2ff53e81d8b0db31))
* **deps:** update dependency hono to v4.13.19 ([#1689](https://github.com/risu729/pateat/issues/1689)) ([abdf184](https://github.com/risu729/pateat/commit/abdf184e526b5f94c3d60536548daf1385c1d664))
* **deps:** update dependency hono to v4.13.20 ([#1796](https://github.com/risu729/pateat/issues/1796)) ([7c47bd6](https://github.com/risu729/pateat/commit/7c47bd67c15fd8d03ba7420925a2ffbb34971132))
* **deps:** update dependency hono to v4.13.21 ([#1805](https://github.com/risu729/pateat/issues/1805)) ([e36e7dd](https://github.com/risu729/pateat/commit/e36e7dd441b892961931904e1266ad8fd3a11686))
* **deps:** update dependency hono to v4.13.22 ([#1832](https://github.com/risu729/pateat/issues/1832)) ([1a48db4](https://github.com/risu729/pateat/commit/1a48db4562fa506684091164d93ca061fcded695))
* **deps:** update dependency hono to v4.13.23 ([#1857](https://github.com/risu729/pateat/issues/1857)) ([bc50e69](https://github.com/risu729/pateat/commit/bc50e695a8445af27ecce09631b8f3adcb6fb5bf))
* **deps:** update dependency hono to v4.13.24 ([#1955](https://github.com/risu729/pateat/issues/1955)) ([d836cfd](https://github.com/risu729/pateat/commit/d836cfda849ff97ea162c1427f2a69079ca20c20))
* **deps:** update dependency hono to v5 ([#1957](https://github.com/risu729/pateat/issues/1957)) ([6d3964d](https://github.com/risu729/pateat/commit/6d3964d40487ff5f39c3a7066bb084b3e6b699ea))
* **deps:** update dependency hono to v5.0.1 ([#2011](https://github.com/risu729/pateat/issues/2011)) ([ddf50e5](https://github.com/risu729/pateat/commit/ddf50e56935186e79d8998b9608473608e405145))
* **deps:** update dependency hono to v5.0.2 ([#2054](https://github.com/risu729/pateat/issues/2054)) ([c711669](https://github.com/risu729/pateat/commit/c7116699d99d68e09b6fa9476b21b2a435276006))
* **deps:** update dependency hono to v5.0.3 ([#2061](https://github.com/risu729/pateat/issues/2061)) ([210f6d0](https://github.com/risu729/pateat/commit/210f6d02b0bb616fa022246a13908800dcd382c4))
* **deps:** update dependency hono to v5.0.4 ([#2202](https://github.com/risu729/pateat/issues/2202)) ([d9e9216](https://github.com/risu729/pateat/commit/d9e9216756b2296e2a8a89d569f23ee51a6fd453))
* **deps:** update dependency hono to v5.0.5 ([#2208](https://github.com/risu729/pateat/issues/2208)) ([a9bded1](https://github.com/risu729/pateat/commit/a9bded1886a59e497ef2ea9bce515ccf6f518b4e))
* **deps:** update dependency i18next to v27.1.5 ([#1718](https://github.com/risu729/pateat/issues/1718)) ([27ce4be](https://github.com/risu729/pateat/commit/27ce4be8f15c50ac1321b72c80747c809aa611b1))
* **deps:** update dependency i18next to v27.2.10 ([#1867](https://github.com/risu729/pateat/issues/1867)) ([9a51dc6](https://github.com/risu729/pateat/commit/9a51dc60a92cf9fd232bdeb71bc11705217cf2f7))
* **deps:** update dependency i18next to v27.2.11 ([#1931](https://github.com/risu729/pateat/issues/1931)) ([897539e](https://github.com/risu729/pateat/commit/897539e42dee0ed94b00900cbc87768d54d9659f))
* **deps:** update dependency i18next to v27.2.12 ([#2044](https://github.com/risu729/pateat/issues/2044)) ([2b44f06](https://github.com/risu729/pateat/commit/2b44f067ae4fd49122bee4c9508d8febdab841c1))
* **deps:** update dependency i18next to v27.2.13 ([#2072](https://github.com/risu729/pateat/issues/2072)) ([298ff0b](https://github.com/risu729/pateat/commit/298ff0b5f617d20bf3e7c765a89376adbaeff5d8))
* **deps:** update dependency i18next to v27.2.14 ([#2117](https://github.com/risu729/pateat/issues/2117)) ([a3a4563](https://github.com/risu729/pateat/commit/a3a4563ec03fe4b7909013fe8f656837ef4ca934))
* **deps:** update dependency i18next to v27.2.15 ([#2124](https://github.com/risu729/pateat/issues/2124)) ([3d2a4af](https://github.com/risu729/pateat/commit/3d2a4afb49dfc17be43693be4b053994275a7d2d))
* **deps:** update dependency i18next to v27.2.16 ([#2192](https://github.com/risu729/pateat/issues/2192)) ([23e82f3](https://github.com/risu729/pateat/commit/23e82f345bdb54a9249b0c93d6abcb589ee7dedf))
* **deps:** update dependency i18next to v27.2.3 ([#1789](https://github.com/risu729/pateat/issues/1789)) ([a461ad7](https://github.com/risu729/pateat/commit/a461ad71e3d0b4c455e8751732a7d9f017966e56))
* **deps:** update dependency i18next to v27.2.4 ([#1798](https://github.com/risu729/pateat/issues/1798)) ([e2be016](https://github.com/risu729/pateat/commit/e2be0169d1a5e126c10959b992f2591ff2e384b8))
* **deps:** update dependency i18next to v27.2.5 ([#1806](https://github.com/risu729/pateat/issues/1806)) ([1a96d65](https://github.com/risu729/pateat/commit/1a96d6532a67bd9d971459a58845ceb8b35430a2))
* **deps:** update dependency i18next to v27.2.6 ([#1813](https://github.com/risu729/pateat/issues/1813)) ([0b917fb](https://github.com/risu729/pateat/commit/0b917fb0ec4c74f366d60fc95cbcaf8fdb860c16))
* **deps:** update dependency i18next to v27.2.7 ([#1827](https://github.com/risu729/pateat/issues/1827)) ([16c1bba](https://github.com/risu729/pateat/commit/16c1bba8ea11d6d7d19624b97826875b7dd46121))
* **deps:** update dependency i18next to v27.2.9 ([#1835](https://github.com/risu729/pateat/issues/1835)) ([94a4798](https://github.com/risu729/pateat/commit/94a4798abc601a0d8735d8ea60f5eef4911c9ee1))
* **deps:** update dependency lucide-react to v1.74.0 ([#1712](https://github.com/risu729/pateat/issues/1712)) ([74fae41](https://github.com/risu729/pateat/commit/74fae41381e42d0fe0f4216a982d7c46c2f8f332))
* **deps:** update dependency lucide-react to v1.75.0 ([#1728](https://github.com/risu729/pateat/issues/1728)) ([fdcc5e2](https://github.com/risu729/pateat/commit/fdcc5e2740f8c27a3d24ac92d7e417540d3d4d1e))
* **deps:** update dependency lucide-react to v1.76.0 ([#1739](https://github.com/risu729/pateat/issues/1739)) ([4349970](https://github.com/risu729/pateat/commit/4349970e6b9075d32fc5801607fac12da38494d6))
* **deps:** update dependency lucide-react to v1.77.0 ([#1748](https://github.com/risu729/pateat/issues/1748)) ([8acd3ae](https://github.com/risu729/pateat/commit/8acd3ae1e5e1be3ca82404517165d2bd4535d660))
* **deps:** update dependency lucide-react to v1.78.0 ([#1807](https://github.com/risu729/pateat/issues/1807)) ([7a65c12](https://github.com/risu729/pateat/commit/7a65c12a0033411aeb0fd764ccaa9f826bf0c9de))
* **deps:** update dependency lucide-react to v1.79.0 ([#1821](https://github.com/risu729/pateat/issues/1821)) ([30772a3](https://github.com/risu729/pateat/commit/30772a3cedaa127f8d0c287ee89263a7c0498fef))
* **deps:** update dependency lucide-react to v1.80.0 ([#1833](https://github.com/risu729/pateat/issues/1833)) ([d34e998](https://github.com/risu729/pateat/commit/d34e998ca8cc95daa9f6107521cf8c3f5e5cb830))
* **deps:** update dependency lucide-react to v1.81.0 ([#1844](https://github.com/risu729/pateat/issues/1844)) ([39e7f56](https://github.com/risu729/pateat/commit/39e7f565eb18b2272d1e638564f27e7c1b38ab77))
* **deps:** update dependency lucide-react to v1.82.0 ([#1860](https://github.com/risu729/pateat/issues/1860)) ([05e8c5c](https://github.com/risu729/pateat/commit/05e8c5cbfc1e8ea2e57d21e8fb9dd5c302927797))
* **deps:** update dependency lucide-react to v1.83.0 ([#1875](https://github.com/risu729/pateat/issues/1875)) ([92e27fc](https://github.com/risu729/pateat/commit/92e27fcc67a3c62be9dd5ab884811b6f17b3decc))
* **deps:** update dependency lucide-react to v1.84.0 ([#1886](https://github.com/risu729/pateat/issues/1886)) ([970c6e5](https://github.com/risu729/pateat/commit/970c6e50eddc1c1b33f209fa3c6a05778e5f7c1b))
* **deps:** update dependency lucide-react to v1.85.0 ([#1904](https://github.com/risu729/pateat/issues/1904)) ([bd71a5b](https://github.com/risu729/pateat/commit/bd71a5b09e31a3cc2d1b0a20b02b4b27328b23d1))
* **deps:** update dependency lucide-react to v1.86.0 ([#1915](https://github.com/risu729/pateat/issues/1915)) ([37657ab](https://github.com/risu729/pateat/commit/37657ab7ef78e1c158eb08c9d4537a1c782d14e8))
* **deps:** update dependency lucide-react to v1.87.0 ([#1923](https://github.com/risu729/pateat/issues/1923)) ([45827ba](https://github.com/risu729/pateat/commit/45827bac9e973aa17738ec9abc0fde67f87a1635))
* **deps:** update dependency lucide-react to v1.88.0 ([#1936](https://github.com/risu729/pateat/issues/1936)) ([0332414](https://github.com/risu729/pateat/commit/03324147a5bc56b5fe0afcb06b18d292e9a450a1))
* **deps:** update dependency lucide-react to v1.89.0 ([#1958](https://github.com/risu729/pateat/issues/1958)) ([fb78be7](https://github.com/risu729/pateat/commit/fb78be76d669dee25851ccba2769496874d09fdf))
* **deps:** update dependency lucide-react to v1.90.0 ([#2045](https://github.com/risu729/pateat/issues/2045)) ([dc0c49e](https://github.com/risu729/pateat/commit/dc0c49eae7a16e40c559bd0c66b2fcd373a5558f))
* **deps:** update dependency lucide-react to v1.91.0 ([#2051](https://github.com/risu729/pateat/issues/2051)) ([124febd](https://github.com/risu729/pateat/commit/124febd1b60be734533de0c44567b64fea226199))
* **deps:** update dependency lucide-react to v1.92.0 ([#2075](https://github.com/risu729/pateat/issues/2075)) ([0b2a3fd](https://github.com/risu729/pateat/commit/0b2a3fd9ab4a07ca73183f14659ff20f1334374c))
* **deps:** update dependency lucide-react to v1.93.0 ([#2080](https://github.com/risu729/pateat/issues/2080)) ([176c9e9](https://github.com/risu729/pateat/commit/176c9e978ce35a8c18bc350d4136a9239524c9e6))
* **deps:** update dependency lucide-react to v1.94.0 ([#2092](https://github.com/risu729/pateat/issues/2092)) ([ce02ef0](https://github.com/risu729/pateat/commit/ce02ef0eb3d5fb349f8ff7e4019b349290f4635a))
* **deps:** update dependency lucide-react to v1.95.0 ([#2206](https://github.com/risu729/pateat/issues/2206)) ([32b3741](https://github.com/risu729/pateat/commit/32b3741a9f794a8792afa6cc64316ed1c2ec4c03))
* **deps:** update dependency react-i18next to v18.0.4 ([#2171](https://github.com/risu729/pateat/issues/2171)) ([10c7212](https://github.com/risu729/pateat/commit/10c72129ec374673c9b21fc0d24b045c0fab85e0))
* **deps:** update dependency recharts to v3.11.0 ([#1723](https://github.com/risu729/pateat/issues/1723)) ([9be6f02](https://github.com/risu729/pateat/commit/9be6f02fe832043ff608f0d516381474449e053c))
* **deps:** update dependency recharts to v3.11.1 ([#1814](https://github.com/risu729/pateat/issues/1814)) ([f2455cc](https://github.com/risu729/pateat/commit/f2455cc995e453263c78248f95dd13e0a9abd2cf))
* **deps:** update dependency recharts to v3.11.2 ([#1868](https://github.com/risu729/pateat/issues/1868)) ([89b86c8](https://github.com/risu729/pateat/commit/89b86c836ea80119886122c22697dd01c75305e1))
* **deps:** update dependency recharts to v3.11.3 ([#1888](https://github.com/risu729/pateat/issues/1888)) ([4134914](https://github.com/risu729/pateat/commit/41349142e7bc1feeca06cb41246d072cb8f69af5))
* **deps:** update dependency tldts to v7.5.5 ([#1745](https://github.com/risu729/pateat/issues/1745)) ([0cf49d8](https://github.com/risu729/pateat/commit/0cf49d81152139cb5e18048326e320789dd06e99))
* **deps:** update dependency tldts to v7.6.0 ([#1838](https://github.com/risu729/pateat/issues/1838)) ([bcad1f4](https://github.com/risu729/pateat/commit/bcad1f4453387ef04cf148e7324daa9fb9eefde6))
* **deps:** update dependency tldts to v7.6.1 ([#1850](https://github.com/risu729/pateat/issues/1850)) ([e032d31](https://github.com/risu729/pateat/commit/e032d3180d5d9f7dfbbb08ae2aea6e855b9090c8))
* **deps:** update dependency tldts to v7.6.10 ([#2177](https://github.com/risu729/pateat/issues/2177)) ([e70d415](https://github.com/risu729/pateat/commit/e70d4156763345a26d4d8c33454dd068dd9ea5ca))
* **deps:** update dependency tldts to v7.6.2 ([#1869](https://github.com/risu729/pateat/issues/1869)) ([b704c12](https://github.com/risu729/pateat/commit/b704c125a86960277dfd12341d39a001243806ce))
* **deps:** update dependency tldts to v7.6.3 ([#1877](https://github.com/risu729/pateat/issues/1877)) ([0f45672](https://github.com/risu729/pateat/commit/0f45672b1ffad9d0b369a81a452ec41f40838303))
* **deps:** update dependency tldts to v7.6.4 ([#1896](https://github.com/risu729/pateat/issues/1896)) ([722cc51](https://github.com/risu729/pateat/commit/722cc51387c3db48362667baaae3c784fbed1ac1))
* **deps:** update dependency tldts to v7.6.5 ([#1940](https://github.com/risu729/pateat/issues/1940)) ([b1dff92](https://github.com/risu729/pateat/commit/b1dff92050545bea35e18512b8b06ff4f53ed6f8))
* **deps:** update dependency tldts to v7.6.6 ([#1944](https://github.com/risu729/pateat/issues/1944)) ([e3bf82f](https://github.com/risu729/pateat/commit/e3bf82ff229f04f88bf60120a23ff391fee5de2c))
* **deps:** update dependency tldts to v7.6.7 ([#2047](https://github.com/risu729/pateat/issues/2047)) ([f32e4a9](https://github.com/risu729/pateat/commit/f32e4a935efbd6b22da61f6f0b5ca9a48a7a8faa))
* **deps:** update dependency tldts to v7.6.8 ([#2056](https://github.com/risu729/pateat/issues/2056)) ([939facc](https://github.com/risu729/pateat/commit/939facc85ce3ec1fcb0755f657dc3300a6f7d578))
* **deps:** update dependency tldts to v7.6.9 ([#2077](https://github.com/risu729/pateat/issues/2077)) ([2bfd8cd](https://github.com/risu729/pateat/commit/2bfd8cd42c8445accb8af51a86e3e039cedde4c1))
* **deps:** update dependency valibot to v1.6.0 ([#1929](https://github.com/risu729/pateat/issues/1929)) ([59cc7b3](https://github.com/risu729/pateat/commit/59cc7b3761ba12cec08ca5750ec17ad3792298b5))
* **deps:** update dependency xstate to v5.33.5 ([#1945](https://github.com/risu729/pateat/issues/1945)) ([1c269fe](https://github.com/risu729/pateat/commit/1c269fe8a6a5eb2e7350e2c2815d81ddf93ec1e9))
* **deps:** update i18next ([#1737](https://github.com/risu729/pateat/issues/1737)) ([6bd7d90](https://github.com/risu729/pateat/commit/6bd7d90ba630dcc59e5da3ce2bd345bab54182ca))
* **deps:** update Recludat to 1.0.2 for Bitwarden SDK 0.2.0-main.1374 ([#2188](https://github.com/risu729/pateat/issues/2188)) ([d7bb5a1](https://github.com/risu729/pateat/commit/d7bb5a1e005abcb2d3196b269533e979597d96b7))
* **deps:** update recludat to v1.1.0 ([#2212](https://github.com/risu729/pateat/issues/2212)) ([df56c92](https://github.com/risu729/pateat/commit/df56c92db4da5e4d7e6ffa9a52c234667aa798cd))
* **deps:** update recludat to v1.2.0 ([#2228](https://github.com/risu729/pateat/issues/2228)) ([53461b7](https://github.com/risu729/pateat/commit/53461b7ce1dd30fe78de05979d31649e08d8dbcc))
* **diagnostics:** log rejudge on recipe.judge lines ([#1982](https://github.com/risu729/pateat/issues/1982)) ([9d8f4a9](https://github.com/risu729/pateat/commit/9d8f4a91c09cf8bba29529275f32bcc830f0474f)), refs [#1674](https://github.com/risu729/pateat/issues/1674)
* **extension:** answer a security key asked right after an early completion with the login's item ([#1690](https://github.com/risu729/pateat/issues/1690)) ([c0a6a93](https://github.com/risu729/pateat/commit/c0a6a934e8235f63aa5da24b4bdc009043137421))
* **extension:** count a handler shown again only while its page shows ([#1755](https://github.com/risu729/pateat/issues/1755)) ([8d3e681](https://github.com/risu729/pateat/commit/8d3e681566a0e1b87232f9446a640eb796668f66))
* **extension:** count only shown sign-in fields in a new page after the submit ([#1775](https://github.com/risu729/pateat/issues/1775)) ([397d0f2](https://github.com/risu729/pateat/commit/397d0f23a6e82c6c85bae44a09896c4a4f583f4c))
* **extension:** fill again a form the page set up once it loaded ([#1963](https://github.com/risu729/pateat/issues/1963)) ([7e4ac6a](https://github.com/risu729/pateat/commit/7e4ac6a3b346f5709aa6874cffa44879815fee59))
* **extension:** go on after a passkey button that asks for the account first ([#1707](https://github.com/risu729/pateat/issues/1707)) ([b7cc94d](https://github.com/risu729/pateat/commit/b7cc94d4c01bd6bc3d42c47236f2a10277c65e64))
* **extension:** keep an SSO method offer over settings it does not read ([#1695](https://github.com/risu729/pateat/issues/1695)) ([f38a157](https://github.com/risu729/pateat/commit/f38a15793c70adc6d7681d362443dd723c765b27))
* **extension:** label a field by its table cell's header when nothing else names it ([#1987](https://github.com/risu729/pateat/issues/1987)) ([8bddb4a](https://github.com/risu729/pateat/commit/8bddb4a1773ce0af5f3ffe0da4b8e5a874e586a1))
* **extension:** leave out read-only fields that show a value, repair code-only layouts ([#1701](https://github.com/risu729/pateat/issues/1701)) ([ada6aba](https://github.com/risu729/pateat/commit/ada6aba772f402fa92d4b8083630b1e062954d1d))
* **extension:** log the SSO IdP leg and carry it past its submit ([#1721](https://github.com/risu729/pateat/issues/1721)) ([5d60e89](https://github.com/risu729/pateat/commit/5d60e8951b6a6b9c05648d90c48d59072e96b304))
* **extension:** name a sign-in form's button by its text when the page repeats it ([#1699](https://github.com/risu729/pateat/issues/1699)) ([1442a47](https://github.com/risu729/pateat/commit/1442a47b0a231e65a6cdc360ae6606cae9345a39))
* **extension:** never answer a passkey request its page moved away from ([#1692](https://github.com/risu729/pateat/issues/1692)) ([61f170b](https://github.com/risu729/pateat/commit/61f170bf7c901251d91d40f9be0a78456d525f0e))
* **extension:** never offer an empty identity or card field for a detail ([#1696](https://github.com/risu729/pateat/issues/1696)) ([fcf743c](https://github.com/risu729/pateat/commit/fcf743c287f750b88493cb59243c979082a635e6))
* **extension:** offer a verification page for classification in a confirmed login's tab ([#1724](https://github.com/risu729/pateat/issues/1724)) ([1c4b5b8](https://github.com/risu729/pateat/commit/1c4b5b84b88b95983244ff7f734c47b823e956da))
* **extension:** offer Fill on a verification page after a worker restart ([#1700](https://github.com/risu729/pateat/issues/1700)) ([69d05d8](https://github.com/risu729/pateat/commit/69d05d8508daa62e58cf121d12f7bcd2a1fd69f1))
* **extension:** press the held button after the person solves a CAPTCHA ([#2227](https://github.com/risu729/pateat/issues/2227)) ([e964866](https://github.com/risu729/pateat/commit/e9648665858752f63f0355aeb1905902139ac063))
* **extension:** read a code input's own label for where its code comes from ([#2107](https://github.com/risu729/pateat/issues/2107)) ([59657a5](https://github.com/risu729/pateat/commit/59657a595d0e2d3e14cb60c58262748bf5f0d21c))
* **extension:** read a page left before a sent code came as no code submitted ([#2167](https://github.com/risu729/pateat/issues/2167)) ([f6e0cd5](https://github.com/risu729/pateat/commit/f6e0cd5853107bfe87cc4f5511b4ddc129d81c37))
* **extension:** record a passkey-button login and a late watched login's methods ([#1717](https://github.com/risu729/pateat/issues/1717)) ([375f211](https://github.com/risu729/pateat/commit/375f211d37a8c867262712fe43de6eb4cc1cf049))
* **extension:** resume a Log in now login on the page its submit loads ([#1753](https://github.com/risu729/pateat/issues/1753)) ([249401f](https://github.com/risu729/pateat/commit/249401f7092cca63e85e33d5e44ee322f774af00))
* **extension:** sign in through an SSO broker page and let Log in now start it ([#1708](https://github.com/risu729/pateat/issues/1708)) ([ce71c5f](https://github.com/risu729/pateat/commit/ce71c5f0f87ae172eac1d80604f92d9c7a6d5aa8))
* **extension:** start SSO by itself on a broker page's first visit ([#1720](https://github.com/risu729/pateat/issues/1720)) ([0a1bb96](https://github.com/risu729/pateat/commit/0a1bb965bb728877c0c8a06374e0d8e59fa61994))
* **extension:** treat an input with a maxlength of 0 as a field that cannot be filled ([#1780](https://github.com/risu729/pateat/issues/1780)) ([adc7572](https://github.com/risu729/pateat/commit/adc75728b614b1599f98693f77a1fce28d46dc85))
* **extension:** type the identifier before a passkey button that waits for it ([#2006](https://github.com/risu729/pateat/issues/2006)) ([e5c1acb](https://github.com/risu729/pateat/commit/e5c1acb971a0c510b107f1a6d0de9b40c270c8ad))
* **extension:** type the TOTP into a watched code page whose only code input is a plain text input ([#1779](https://github.com/risu729/pateat/issues/1779)) ([d0ee980](https://github.com/risu729/pateat/commit/d0ee980111aacbc95376192a290b1837384d96e9))
* **extension:** wait for the person while a CAPTCHA keeps the button disabled ([#2119](https://github.com/risu729/pateat/issues/2119)) ([4758de1](https://github.com/risu729/pateat/commit/4758de11856a1d69dec9df2db9dafb60488b495c))
* **generation:** fill a custom field in a sign-in's password input only where the input names it ([#1795](https://github.com/risu729/pateat/issues/1795)) ([e2253c5](https://github.com/risu729/pateat/commit/e2253c5a07549ce1cdabc29b5d342342a296eca6))
* **generation:** fill a custom field in a verification's password input only where the input names it ([#1785](https://github.com/risu729/pateat/issues/1785)) ([1936ca0](https://github.com/risu729/pateat/commit/1936ca0896066610422d7c3641c5e56fb78b721f))
* **generation:** judge a kept challenge again once its inputs' labels change ([#1988](https://github.com/risu729/pateat/issues/1988)) ([30192dc](https://github.com/risu729/pateat/commit/30192dce16f2be9b395183fe6afe37afcd935244))
* **generation:** send a username-only item's start page to Claude, and say when its repair is not due ([#2037](https://github.com/risu729/pateat/issues/2037)) ([9399495](https://github.com/risu729/pateat/commit/9399495997791f0664d9d24b4b8d58742d72f9fb))
* **inference:** submit by Enter only from a field inside a form ([#1765](https://github.com/risu729/pateat/issues/1765)) ([9b89073](https://github.com/risu729/pateat/commit/9b89073a7ae8043623bc9c07b3bf3d95df23e665))
* keep the current SSO check when page notifications overlap ([#2186](https://github.com/risu729/pateat/issues/2186)) ([c3dd98f](https://github.com/risu729/pateat/commit/c3dd98fa1cca0390b54fde98ab47fe82dbddfb7e))
* **login:** accept an SSO return on another site the RP item matches ([#1876](https://github.com/risu729/pateat/issues/1876)) ([5980f2e](https://github.com/risu729/pateat/commit/5980f2e0094ac7416dba82d8ab9db6cec4412cd5)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** announce again after a URL change in place ends an SSO offer ([#1873](https://github.com/risu729/pateat/issues/1873)) ([1db0eb2](https://github.com/risu729/pateat/commit/1db0eb2544052ba1739fda91902f7baea82e8577)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** complete a watched login once the modal in front of its closed sign-in dialog closes ([#1976](https://github.com/risu729/pateat/issues/1976)) ([3ceea13](https://github.com/risu729/pateat/commit/3ceea13b9ced6552c8e3b8e9cce3e14d6f75e345)), refs [#1674](https://github.com/risu729/pateat/issues/1674)
* **login:** count a step's 15 s from delivery and read an SSO hop's mapping once per check ([#1754](https://github.com/risu729/pateat/issues/1754)) ([82e5257](https://github.com/risu729/pateat/commit/82e525733c03adda4867eb1377539df10adf1df9))
* **login:** describe Zenn's mailed-code tel input and take it as a judged code field ([#2096](https://github.com/risu729/pateat/issues/2096)) ([739d5a4](https://github.com/risu729/pateat/commit/739d5a4002a2723ff949fcf956527c6ebdddf755))
* **login:** end a moved login before the new origin's SSO offer ([#1862](https://github.com/risu729/pateat/issues/1862)) ([fdf9b85](https://github.com/risu729/pateat/commit/fdf9b85098265780244befdeb56c2aa0662a2f33)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** fill an identifier split over several inputs ([#1774](https://github.com/risu729/pateat/issues/1774)) ([274f590](https://github.com/risu729/pateat/commit/274f5903101bfe108b9b94c201032a0a173956c5))
* **login:** hold nothing after a login that only advanced an identifier ([#1863](https://github.com/risu729/pateat/issues/1863)) ([a3e554d](https://github.com/risu729/pateat/commit/a3e554daa27238048c3c55bb8eeea5d772e23433)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** judge a page that hides its sign-in form to ask for a code ([#1784](https://github.com/risu729/pateat/issues/1784)) ([e355609](https://github.com/risu729/pateat/commit/e3556098bb43d18ebcea7c37ddd4e1e8d5c15f62))
* **login:** judge a page whose modal stands in front of a closed sign-in dialog ([#1974](https://github.com/risu729/pateat/issues/1974)) ([6e97f7c](https://github.com/risu729/pateat/commit/6e97f7cb1f2e399fd76859601ff958742a1db380)), refs [#1674](https://github.com/risu729/pateat/issues/1674)
* **login:** judge afresh any page whose sign-in form a closed dialog hides, watched or not ([#1979](https://github.com/risu729/pateat/issues/1979)) ([40f83ec](https://github.com/risu729/pateat/commit/40f83ec54c4cdb2a297f3be56f81519fbdbf0402)), refs [#1674](https://github.com/risu729/pateat/issues/1674)
* **login:** log a verification fill that ends before its page reports its step shown ([#1776](https://github.com/risu729/pateat/issues/1776)) ([aad2b08](https://github.com/risu729/pateat/commit/aad2b0855112f564b6dde4a94c684c7fb85cde28))
* **login:** log an ended login once per document when a restarted worker readmits its page ([#1977](https://github.com/risu729/pateat/issues/1977)) ([f91c62c](https://github.com/risu729/pateat/commit/f91c62caef869b1f506f96933ad7319efa0d0cab))
* **login:** log every unchanged resume once per document ([#1978](https://github.com/risu729/pateat/issues/1978)) ([bd83790](https://github.com/risu729/pateat/commit/bd8379086788d22b9c2cf729427235ba83b30e11))
* **login:** log how a verification page's fill ended ([#1764](https://github.com/risu729/pateat/issues/1764)) ([c2e5468](https://github.com/risu729/pateat/commit/c2e54686a3af9466b51fdf8bf7aa3c7213103869))
* **login:** name why an SSO method offer waited when it ends unanswered ([#1852](https://github.com/risu729/pateat/issues/1852)) ([43eeaec](https://github.com/risu729/pateat/commit/43eeaec5e7888abcd82d6b97f432cf6fe7cd0e8b)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** press controls of a javascript: form or link from the page's world ([#1757](https://github.com/risu729/pateat/issues/1757)) ([cae8440](https://github.com/risu729/pateat/commit/cae8440cbcac232266968c28fbc3bfc67472569b))
* **login:** press Yes on a stay-signed-in question after a native login's submit ([#1792](https://github.com/risu729/pateat/issues/1792)) ([dfccd40](https://github.com/risu729/pateat/commit/dfccd4010b0bdf139f5401d20d5d78a38f595047))
* **login:** read an empty settled page again once it draws click layers ([#1861](https://github.com/risu729/pateat/issues/1861)) ([5e6efa9](https://github.com/risu729/pateat/commit/5e6efa9724029465fe6aa85e908d62e287fe67f7))
* **login:** read where a split code's code comes from around its first input ([#2036](https://github.com/risu729/pateat/issues/2036)) ([f50aead](https://github.com/risu729/pateat/commit/f50aead5f4b99898f8783d19630baa068e906e87))
* **login:** say a code came after the page was left to the person, not that the login ended ([#2110](https://github.com/risu729/pateat/issues/2110)) ([80b079b](https://github.com/risu729/pateat/commit/80b079b64c3852ef77dce3f20b66402543d390a7))
* **login:** send a start page for repair when a fill's element is of another kind ([#1858](https://github.com/risu729/pateat/issues/1858)) ([b5c6564](https://github.com/risu729/pateat/commit/b5c65647ff2c931eb43914d7fdbf30bf162d8ae2)), refs [#1847](https://github.com/risu729/pateat/issues/1847)
* **login:** start a sent-route login once its page is shown or its window focused ([#2097](https://github.com/risu729/pateat/issues/2097)) ([dd2b49a](https://github.com/risu729/pateat/commit/dd2b49a089d8bc3e12de458aa6c512243cf28b02))
* **login:** take a split code without one-time-code as the TOTP rule does ([#2031](https://github.com/risu729/pateat/issues/2031)) ([a08e8d2](https://github.com/risu729/pateat/commit/a08e8d22af473be227661d93f2c0798589de903f))
* **login:** take the sent route for a pick in the popup, which holds the focus ([#2041](https://github.com/risu729/pateat/issues/2041)) ([9f869e3](https://github.com/risu729/pateat/commit/9f869e375409e5e18d777c22a7fdefa02a706e5c))
* **login:** take the sent route on an item's first login, and say why not ([#2032](https://github.com/risu729/pateat/issues/2032)) ([7f37559](https://github.com/risu729/pateat/commit/7f3755986c939e53172dc4ac9af30245444b3157))
* **login:** wait when a pressed IdP step is read again before its page moves on ([#1934](https://github.com/risu729/pateat/issues/1934)) ([92880e7](https://github.com/risu729/pateat/commit/92880e743c89c7c38bc272b3a1bd814843d2f54c))
* **login:** watch an SSO page announced before it renders ([#1883](https://github.com/risu729/pateat/issues/1883)) ([2eb76ff](https://github.com/risu729/pateat/commit/2eb76fffe07f26739f96d734b1d96d27154106e4))
* **observation:** describe a password modal without the page behind it ([#1971](https://github.com/risu729/pateat/issues/1971)) ([6bf821a](https://github.com/risu729/pateat/commit/6bf821ab5d3b4339d7b58c41a73ceddbd3e8824e)), refs [#1666](https://github.com/risu729/pateat/issues/1666)
* **observation:** treat Ember's per-load element IDs as changing ([#1777](https://github.com/risu729/pateat/issues/1777)) ([098106a](https://github.com/risu729/pateat/commit/098106a9dec544932b8d2b0b486478dd48cd717b))
* **page:** click with a person's click count so a page that checks event.detail reacts ([#1797](https://github.com/risu729/pateat/issues/1797)) ([51625db](https://github.com/risu729/pateat/commit/51625db4301d14c7bd25012d0ca276fee6dd9a2e))
* **passkeys:** refuse only Chrome's automatic passkey upgrade after a sign-in ([#1802](https://github.com/risu729/pateat/issues/1802)) ([721a1ff](https://github.com/risu729/pateat/commit/721a1ffbd03303f3d018871dcc8f25e57210da7c))
* **popup:** say a code's tab was closed only when it was ([#2103](https://github.com/risu729/pateat/issues/2103)) ([85f06c4](https://github.com/risu729/pateat/commit/85f06c4396e2c7709db73520ff8ab7b88c0d09fb))
* **service:** take a plain text code input with a maxlength of 6 to 10 as the judge's code field ([#1763](https://github.com/risu729/pateat/issues/1763)) ([de16d00](https://github.com/risu729/pateat/commit/de16d00e95ac75797f3d5ef15cc80e51adf7798f)), refs [#1750](https://github.com/risu729/pateat/issues/1750)
* **sso:** judge a return page kept unclear again once it offers other candidates ([#1778](https://github.com/risu729/pateat/issues/1778)) ([ebbb79a](https://github.com/risu729/pateat/commit/ebbb79a0cec07046968121cec868715f31bb1e25))
* **sso:** keep the flow when the tab leaves an IdP page mid-admission, and keep its mapping across checks ([#1773](https://github.com/risu729/pateat/issues/1773)) ([dff3cf6](https://github.com/risu729/pateat/commit/dff3cf6d312604a12d44c35142d62ead1fb2023e))
* **sso:** look up a learned RP marker among links ([#1782](https://github.com/risu729/pateat/issues/1782)) ([12dafa5](https://github.com/risu729/pateat/commit/12dafa5d637bc17a592130fb3c913821d311dd6e))
* **sso:** record an RP return on another origin of the RP's site ([#1741](https://github.com/risu729/pateat/issues/1741)) ([f5cbc58](https://github.com/risu729/pateat/commit/f5cbc5879d86a6a86a2c70186b8899f7c72c8013))
* **vault:** keep the deferral clock across brief skips and log why a sync waits ([#1845](https://github.com/risu729/pateat/issues/1845)) ([e437c1e](https://github.com/risu729/pateat/commit/e437c1ea8e67d66ac67add44bd7fffc2a07e5457))
* **vault:** past the deferral limit, keep new pages out instead of deferring ([#1997](https://github.com/risu729/pateat/issues/1997)) ([3cff1ae](https://github.com/risu729/pateat/commit/3cff1aeb15db174ddde41c6b3113534932c0dd7b))


### Performance Improvements

* **extension:** read managed usernames compared with a page together ([#2213](https://github.com/risu729/pateat/issues/2213)) ([751d407](https://github.com/risu729/pateat/commit/751d4072f97702357fceb401249c9d7724fa96e1))
* **login:** check an IdP hop's SSO scope once per policy check ([#1884](https://github.com/risu729/pateat/issues/1884)) ([f0e7b55](https://github.com/risu729/pateat/commit/f0e7b5506bdce7afd5793696f5ebeb6cdcc8a1c5))
* **vault:** admit a vault record once per revision and keep each session catalog ([#1880](https://github.com/risu729/pateat/issues/1880)) ([e7f7a1b](https://github.com/risu729/pateat/commit/e7f7a1b5b38c6f48d303ae4688a5d3aa3a55c97b))
