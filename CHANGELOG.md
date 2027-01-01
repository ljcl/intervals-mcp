# Changelog

## [3.10.1](https://github.com/ljcl/intervals-mcp/compare/v3.10.0...v3.10.1) (2026-12-31)


### Bug Fixes

* **server:** describe the chart cards as they are, and check every read tool weekly ([#716](https://github.com/ljcl/intervals-mcp/issues/716)) ([9438a35](https://github.com/ljcl/intervals-mcp/commit/9438a356cb40b77b0b8a1dd530fbc29043f7b922))

## [3.10.0](https://github.com/ljcl/intervals-mcp/compare/v3.9.0...v3.10.0) (2026-12-29)


### Features

* show each break from running and the return after it ([#706](https://github.com/ljcl/intervals-mcp/issues/706)) ([c7c308a](https://github.com/ljcl/intervals-mcp/commit/c7c308aacf57a6ce97951878b5ba0fe96dce2027))
* **ui:** give the MCP App cards one layout, and Storybook the tools to keep it ([#711](https://github.com/ljcl/intervals-mcp/issues/711)) ([f833ea4](https://github.com/ljcl/intervals-mcp/commit/f833ea498ff6239f26207d584244a71ea2f82812))


### Bug Fixes

* stop get-interval-analysis contradicting itself near the HR limit ([#710](https://github.com/ljcl/intervals-mcp/issues/710)) ([aa7eba7](https://github.com/ljcl/intervals-mcp/commit/aa7eba7658f10cb90245fe6e832d0b42683b3e4d))


### Performance Improvements

* cut repeated code and speed up stream and route reads ([#708](https://github.com/ljcl/intervals-mcp/issues/708)) ([ae32f5d](https://github.com/ljcl/intervals-mcp/commit/ae32f5da09c8a49dcf72542edf630d0fd3e7b9f3))

## [3.9.0](https://github.com/ljcl/intervals-mcp/compare/v3.8.1...v3.9.0) (2026-12-29)


### Features

* compare past races with the prediction from the day before ([#704](https://github.com/ljcl/intervals-mcp/issues/704)) ([9ebdb70](https://github.com/ljcl/intervals-mcp/commit/9ebdb706fd2aab9a6b6aa6dd7248b002ddd39661))
* compare two training blocks, lined up by the days before each race ([#700](https://github.com/ljcl/intervals-mcp/issues/700)) ([2c77c04](https://github.com/ljcl/intervals-mcp/commit/2c77c04d7a936fb9356a98f5e6073970df38acbc))
* name the steady runs that were mostly above zone 2 ([#702](https://github.com/ljcl/intervals-mcp/issues/702)) ([5ca4fc6](https://github.com/ljcl/intervals-mcp/commit/5ca4fc633520c33d25100478d79bfe55c2589b40))
* show the tapped day under the fitness and wellness charts on a phone ([#703](https://github.com/ljcl/intervals-mcp/issues/703)) ([46daa80](https://github.com/ljcl/intervals-mcp/commit/46daa800b660ca2683b3418af8ce69570a1c27ee))


### Bug Fixes

* use intervals.icu's own effort words, and keep scheduled messages short ([#705](https://github.com/ljcl/intervals-mcp/issues/705)) ([ae5c57e](https://github.com/ljcl/intervals-mcp/commit/ae5c57ef5a50b98a05f4c5659310d6d595da552a))

## [3.8.1](https://github.com/ljcl/intervals-mcp/compare/v3.8.0...v3.8.1) (2026-12-28)


### Bug Fixes

* catch a false climb that the total gains hide, and pace a goal with no efforts ([#693](https://github.com/ljcl/intervals-mcp/issues/693)) ([6b6f813](https://github.com/ljcl/intervals-mcp/commit/6b6f813b06a191257bd8b4d038617f485dd74afc))

## [3.8.0](https://github.com/ljcl/intervals-mcp/compare/v3.7.1...v3.8.0) (2026-12-28)


### Features

* answer shoe use, niggle and fuelling questions from synced data ([#679](https://github.com/ljcl/intervals-mcp/issues/679)) ([df73193](https://github.com/ljcl/intervals-mcp/commit/df7319303141a7d4dc2cd2efdc6c122d3a1ce669))
* ask Claude about a run, a day or a week from a chart card ([#689](https://github.com/ljcl/intervals-mcp/issues/689)) ([c50164d](https://github.com/ljcl/intervals-mcp/commit/c50164db6017ee74292206ee7f29e79f37a3b9e8))
* chart cards fill the screen in fullscreen ([#687](https://github.com/ljcl/intervals-mcp/issues/687)) ([4e09d07](https://github.com/ljcl/intervals-mcp/commit/4e09d07dfa8e5930b6c037f68432b6d2d42deb6c))
* open the training load, fitness and wellness cards without asking ([#688](https://github.com/ljcl/intervals-mcp/issues/688)) ([b184f48](https://github.com/ljcl/intervals-mcp/commit/b184f48efc5fe8c0d75bfbee7ebacadcd3782d49))
* plan race day by the course and the plan, and mark a run as a race ([#684](https://github.com/ljcl/intervals-mcp/issues/684)) ([74d701f](https://github.com/ljcl/intervals-mcp/commit/74d701f126aba522e19bd24d203cbb9b8a67d04a))
* scheduled messages, an after-run check-in and a workout briefing ([#685](https://github.com/ljcl/intervals-mcp/issues/685)) ([660f9cf](https://github.com/ljcl/intervals-mcp/commit/660f9cfcb1c1233b436d4087768998cddca231bf))
* splits, reps and a week panel in the chart cards on a phone ([#681](https://github.com/ljcl/intervals-mcp/issues/681)) ([5a001f7](https://github.com/ljcl/intervals-mcp/commit/5a001f7c62b736e272e9dd95e6aafdc503ca9d72))


### Bug Fixes

* match climb, GAP and swim interval pace to what happened on the ground ([#686](https://github.com/ljcl/intervals-mcp/issues/686)) ([226d42a](https://github.com/ljcl/intervals-mcp/commit/226d42a29303532bd79c4169d9c0aa3a8ca34e3d))

## [3.7.1](https://github.com/ljcl/intervals-mcp/compare/v3.7.0...v3.7.1) (2026-12-27)


### Bug Fixes

* **deps:** move to Bun 1.5.0 ([#672](https://github.com/ljcl/intervals-mcp/issues/672)) ([5f2da48](https://github.com/ljcl/intervals-mcp/commit/5f2da48c6def82f27398eea8be804fe77d1ab596))
* **deps:** update MapLibre, Vite, Storybook 11.1 and the Node build image ([#675](https://github.com/ljcl/intervals-mcp/issues/675)) ([59f3cca](https://github.com/ljcl/intervals-mcp/commit/59f3cca841cbdd47cbe4bf2fb144d241bf5e8c75))
* **server:** give no decoupling band to a run with one hard effort ([#677](https://github.com/ljcl/intervals-mcp/issues/677)) ([6e40163](https://github.com/ljcl/intervals-mcp/commit/6e40163d9ffd1ea1f784a691994843de1bda5a83))

## [3.7.0](https://github.com/ljcl/intervals-mcp/compare/v3.6.1...v3.7.0) (2026-12-27)


### Features

* **server:** add log-activity to log a run the watch missed ([#665](https://github.com/ljcl/intervals-mcp/issues/665)) ([6249864](https://github.com/ljcl/intervals-mcp/commit/6249864e98c5c40d92168bcf5959f05684bab06f)), closes [#604](https://github.com/ljcl/intervals-mcp/issues/604)
* **server:** warn about smoke and strong sun beside run times ([#671](https://github.com/ljcl/intervals-mcp/issues/671)) ([ab6f749](https://github.com/ljcl/intervals-mcp/commit/ab6f749ce9707184ef73f005ef671f68e2c5bd1b))


### Bug Fixes

* **deps:** move Storybook to 11 and update the MCP SDK, MapLibre and Base UI ([#669](https://github.com/ljcl/intervals-mcp/issues/669)) ([1be747b](https://github.com/ljcl/intervals-mcp/commit/1be747be70fc0cfa7d9b56ca71e2d12770bfb1d5))

## [3.6.1](https://github.com/ljcl/intervals-mcp/compare/v3.6.0...v3.6.1) (2026-12-24)


### Bug Fixes

* **server:** make corridor counts, trends and found stretches consistent ([#661](https://github.com/ljcl/intervals-mcp/issues/661)) ([5827383](https://github.com/ljcl/intervals-mcp/commit/58273835600c6d2c9dddee4c1bef5a6cd9d40dd6))
* **server:** rank run times by the stated 1 °C rule and show the cold end ([#658](https://github.com/ljcl/intervals-mcp/issues/658)) ([04ec693](https://github.com/ljcl/intervals-mcp/commit/04ec69390abf6f04797b28059ce706420f3d6131))
* **server:** say what races, long run halves, the brief and search leave out ([#660](https://github.com/ljcl/intervals-mcp/issues/660)) ([f954f73](https://github.com/ljcl/intervals-mcp/commit/f954f73e311776478ee5a18c617befeae524a857))
* **server:** stop reading a broken-up easy run as a rep session ([#659](https://github.com/ljcl/intervals-mcp/issues/659)) ([942509a](https://github.com/ljcl/intervals-mcp/commit/942509a071f1fb11ffb063f18e7845efda5c9424))

## [3.6.0](https://github.com/ljcl/intervals-mcp/compare/v3.5.0...v3.6.0) (2026-12-24)


### Features

* **server:** answer "should I run hard today?" in one call ([#651](https://github.com/ljcl/intervals-mcp/issues/651)) ([1ada926](https://github.com/ljcl/intervals-mcp/commit/1ada926a6c18e8646552b4170e9739d3ebb1e66e)), closes [#593](https://github.com/ljcl/intervals-mcp/issues/593)
* **server:** filter and sort list-activities, across all history ([#647](https://github.com/ljcl/intervals-mcp/issues/647)) ([0d5b2de](https://github.com/ljcl/intervals-mcp/commit/0d5b2de98868b209832999a21476652dfb6f5f3f)), closes [#600](https://github.com/ljcl/intervals-mcp/issues/600)
* **server:** find the best time to run from the forecast ([#650](https://github.com/ljcl/intervals-mcp/issues/650)) ([953a005](https://github.com/ljcl/intervals-mcp/commit/953a0054e6d211577389cddd9013bb71fb6568c4)), closes [#592](https://github.com/ljcl/intervals-mcp/issues/592)
* **server:** keep the track of every outdoor run for route history ([#652](https://github.com/ljcl/intervals-mcp/issues/652)) ([06b6b1b](https://github.com/ljcl/intervals-mcp/commit/06b6b1b44562f3d0a06cf973f2a23ea3de998416)), closes [#602](https://github.com/ljcl/intervals-mcp/issues/602)
* **server:** map everywhere the athlete has run ([#654](https://github.com/ljcl/intervals-mcp/issues/654)) ([a068a92](https://github.com/ljcl/intervals-mcp/commit/a068a92053f9589cde891d8cd44be7c5fcc77c6b)), closes [#605](https://github.com/ljcl/intervals-mcp/issues/605)
* **server:** recap a month or a year of running in one call ([#648](https://github.com/ljcl/intervals-mcp/issues/648)) ([3e3374b](https://github.com/ljcl/intervals-mcp/commit/3e3374b1ae872db7c159e0f8d73e09b9bdb79f59)), closes [#601](https://github.com/ljcl/intervals-mcp/issues/601)
* **server:** say when an efficiency change may be the weather ([#645](https://github.com/ljcl/intervals-mcp/issues/645)) ([19cd2cf](https://github.com/ljcl/intervals-mcp/commit/19cd2cf9d35ae8304972fb7e80d08b55b2dd3af0)), closes [#594](https://github.com/ljcl/intervals-mcp/issues/594)
* **server:** say whether HRV, resting HR and sleep are usual for me ([#644](https://github.com/ljcl/intervals-mcp/issues/644)) ([6823056](https://github.com/ljcl/intervals-mcp/commit/6823056c2c935757aec86e77d48606e77120762f)), closes [#591](https://github.com/ljcl/intervals-mcp/issues/591)
* **server:** show how the long runs of a block progressed ([#646](https://github.com/ljcl/intervals-mcp/issues/646)) ([2287cc8](https://github.com/ljcl/intervals-mcp/commit/2287cc8ec0c449f27428bd958023074baa9cbacc)), closes [#599](https://github.com/ljcl/intervals-mcp/issues/599)
* **server:** show wind and rain, and how much of each half was into the wind ([#649](https://github.com/ljcl/intervals-mcp/issues/649)) ([8c29283](https://github.com/ljcl/intervals-mcp/commit/8c292839fc6c7fa66e463280cf38f05d0adc01b0)), closes [#595](https://github.com/ljcl/intervals-mcp/issues/595)
* **server:** time every run over a saved corridor ([#653](https://github.com/ljcl/intervals-mcp/issues/653)) ([d5ba3d1](https://github.com/ljcl/intervals-mcp/commit/d5ba3d109535c3d9d3196123a667a3982245eae6)), closes [#603](https://github.com/ljcl/intervals-mcp/issues/603)


### Bug Fixes

* **server:** say when today's wellness has not synced yet ([#643](https://github.com/ljcl/intervals-mcp/issues/643)) ([90940fb](https://github.com/ljcl/intervals-mcp/commit/90940fbe4b93f21b3ac88cd47de5bb1567406ec8)), closes [#590](https://github.com/ljcl/intervals-mcp/issues/590)

## [3.5.0](https://github.com/ljcl/intervals-mcp/compare/v3.4.0...v3.5.0) (2026-12-23)


### Features

* **server:** compare planned steps with the laps that ran them ([#639](https://github.com/ljcl/intervals-mcp/issues/639)) ([3d1ac6c](https://github.com/ljcl/intervals-mcp/commit/3d1ac6ced0e8ca0dde8668cec95a44b5f99ff647))
* **server:** follow one target pace across a training block ([#642](https://github.com/ljcl/intervals-mcp/issues/642)) ([ddf4b87](https://github.com/ljcl/intervals-mcp/commit/ddf4b875217d803ccf78fe8fd1459fa21d0e8210))
* **server:** say what a run was meant to be in the run summary ([#641](https://github.com/ljcl/intervals-mcp/issues/641)) ([a415ab3](https://github.com/ljcl/intervals-mcp/commit/a415ab30dccaf2953bdfeae7ed49eb8c769a41e5))


### Bug Fixes

* **server:** stop judging rep sessions by steady-run rules ([#638](https://github.com/ljcl/intervals-mcp/issues/638)) ([cb1c1a1](https://github.com/ljcl/intervals-mcp/commit/cb1c1a18505d8d6e478c7602cc9f59367994ee2a)), closes [#582](https://github.com/ljcl/intervals-mcp/issues/582)

## [3.4.0](https://github.com/ljcl/intervals-mcp/compare/v3.3.1...v3.4.0) (2026-12-22)


### Features

* **server:** name missing load in totals and check threshold pace ([#637](https://github.com/ljcl/intervals-mcp/issues/637)) ([b6de876](https://github.com/ljcl/intervals-mcp/commit/b6de8764e8afe91ca679a18e80987b968bded12d)), closes [#580](https://github.com/ljcl/intervals-mcp/issues/580) [#583](https://github.com/ljcl/intervals-mcp/issues/583)
* **server:** show planned workouts against what was done ([#635](https://github.com/ljcl/intervals-mcp/issues/635)) ([19a58bd](https://github.com/ljcl/intervals-mcp/commit/19a58bdd4c94888025c3caf20c5789dd9e999199)), closes [#585](https://github.com/ljcl/intervals-mcp/issues/585)

## [3.3.1](https://github.com/ljcl/intervals-mcp/compare/v3.3.0...v3.3.1) (2026-12-22)


### Bug Fixes

* **deps:** bump node from 26.13.1-trixie-slim to 26.14.0-trixie-slim in /apps/server in the docker-minor-patch group ([#562](https://github.com/ljcl/intervals-mcp/issues/562)) ([9de010a](https://github.com/ljcl/intervals-mcp/commit/9de010a4b37f0336deb1b9421353602094a36eed))
* **deps:** bump node from 26.14.0-trixie-slim to 26.15.0-trixie-slim in /apps/server in the docker-minor-patch group ([#570](https://github.com/ljcl/intervals-mcp/issues/570)) ([55ec27c](https://github.com/ljcl/intervals-mcp/commit/55ec27c685449cb8f07c331b12ddb799fcb5f0eb))
* **deps:** bump the production-minor-patch group with 2 updates ([#565](https://github.com/ljcl/intervals-mcp/issues/565)) ([a07a88e](https://github.com/ljcl/intervals-mcp/commit/a07a88e3cd31eb595276c0b67e59a02d982cd8b1))
* **server:** correct race predictions, plan projections, missing load and rep detection ([#633](https://github.com/ljcl/intervals-mcp/issues/633)) ([1cc65f6](https://github.com/ljcl/intervals-mcp/commit/1cc65f628b665d26b018c0cd40a2de2fcdf07bb7))

## [3.3.0](https://github.com/ljcl/intervals-mcp/compare/v3.2.0...v3.3.0) (2026-12-12)


### Features

* **server:** export-route download URL and a basemap in the route picture ([#560](https://github.com/ljcl/intervals-mcp/issues/560)) ([23e26d6](https://github.com/ljcl/intervals-mcp/commit/23e26d6112368fb83a6cf4c01e40c473bcaafaca))


### Bug Fixes

* **deps:** update all non-major dependencies (&lt;a ([194241b](https://github.com/ljcl/intervals-mcp/commit/194241b1f855cf9984801c65027900d183aaadf8))

## [3.2.0](https://github.com/ljcl/intervals-mcp/compare/v3.1.0...v3.2.0) (2026-12-06)


### Features

* **server:** prefer waterfront paths in route suggestions ([#550](https://github.com/ljcl/intervals-mcp/issues/550)) ([2311631](https://github.com/ljcl/intervals-mcp/commit/23116311b8375b2b06e5892ec91325b46d84f8a3))

## [3.1.0](https://github.com/ljcl/intervals-mcp/compare/v3.0.0...v3.1.0) (2026-12-01)


### Features

* **server:** add search-wellness-comments tool ([#548](https://github.com/ljcl/intervals-mcp/issues/548)) ([e6f6595](https://github.com/ljcl/intervals-mcp/commit/e6f659530305d1298452908ca92818952b21802e))
* **server:** compare corrected and barometric elevation in one call ([#516](https://github.com/ljcl/intervals-mcp/issues/516)) ([8abf1c8](https://github.com/ljcl/intervals-mcp/commit/8abf1c844ddb016ac48d593f01e008cb088b309d))
* **server:** confirm gear retirement and corridor deletion through the host ([#535](https://github.com/ljcl/intervals-mcp/issues/535)) ([da954a8](https://github.com/ljcl/intervals-mcp/commit/da954a8ac7ffe3ad2f010d54f7450daa284ed661))
* **server:** confirm replace-mode writes through the host ([#514](https://github.com/ljcl/intervals-mcp/issues/514)) ([f461ece](https://github.com/ljcl/intervals-mcp/commit/f461ece2c25d16fc0367c2240efe697403cc405e))
* **server:** find text in activity descriptions with list-activities textContains ([#549](https://github.com/ljcl/intervals-mcp/issues/549)) ([e87cbf9](https://github.com/ljcl/intervals-mcp/commit/e87cbf995ebe40aa12d9632d26f70dfb6873949e))
* **server:** follow the intervals.icu settings that change its own numbers ([#518](https://github.com/ljcl/intervals-mcp/issues/518)) ([fda6276](https://github.com/ljcl/intervals-mcp/commit/fda6276a3dc10bee030e32dd39b4c607d13a870b))
* **server:** say that a run is indoors, and warn on the athlete's ignore marks ([#519](https://github.com/ljcl/intervals-mcp/issues/519)) ([1c7fc38](https://github.com/ljcl/intervals-mcp/commit/1c7fc3829ce701fed16ba325cd1371c555e3b278))
* **server:** serve skills over MCP, starting with activity-writes ([#534](https://github.com/ljcl/intervals-mcp/issues/534)) ([d457961](https://github.com/ljcl/intervals-mcp/commit/d45796132e83626fae26257179fddd46f15d7a7a))
* **server:** ship the capability reference as MCP skills ([#536](https://github.com/ljcl/intervals-mcp/issues/536)) ([589ed48](https://github.com/ljcl/intervals-mcp/commit/589ed489819b7c788de25a11b9f6ae6d59722fe2))


### Bug Fixes

* **deps:** bump node from 26.13.0-trixie-slim to 26.13.1-trixie-slim in /apps/server in the docker-minor-patch group ([#520](https://github.com/ljcl/intervals-mcp/issues/520)) ([3443fc4](https://github.com/ljcl/intervals-mcp/commit/3443fc48dfbe04408f6b36d75706cf3fc1ba1df8))
* **deps:** bump oven/bun from 1.4.4-distroless to 1.4.5-distroless in /apps/server in the docker-minor-patch group ([#540](https://github.com/ljcl/intervals-mcp/issues/540)) ([69a3dbe](https://github.com/ljcl/intervals-mcp/commit/69a3dbeaa811df7cd17f5c80548ccfa6d1f819c1))
* **deps:** bump the production-minor-patch group with 2 updates ([#523](https://github.com/ljcl/intervals-mcp/issues/523)) ([be6d177](https://github.com/ljcl/intervals-mcp/commit/be6d1778f19abea129bf9435c2bd9abb8f453d04))
* **server:** call OpenRouteService at api.heigit.org ([#539](https://github.com/ljcl/intervals-mcp/issues/539)) ([8fe7bad](https://github.com/ljcl/intervals-mcp/commit/8fe7bad90adbcd2f38f0be5e11bff1ab1bd0150b))
* **server:** keep short WORK laps in interval analysis ([#533](https://github.com/ljcl/intervals-mcp/issues/533)) ([4e86282](https://github.com/ljcl/intervals-mcp/commit/4e86282742a80870815948b2a3a4b057afab1b48))
* **server:** name the questions list-activities and update-wellness answer, for tool search ([#537](https://github.com/ljcl/intervals-mcp/issues/537)) ([d8a68fb](https://github.com/ljcl/intervals-mcp/commit/d8a68fb738055fb254419a14b627fdcb9a43e539))

## [3.0.0](https://github.com/ljcl/intervals-mcp/compare/v2.19.0...v3.0.0) (2026-11-19)


### ⚠ BREAKING CHANGES

* safer defaults and operator visibility ([#492](https://github.com/ljcl/intervals-mcp/issues/492))

### Features

* **apps:** show what the text says, third pass ([#494](https://github.com/ljcl/intervals-mcp/issues/494)) ([a308871](https://github.com/ljcl/intervals-mcp/commit/a308871a6fcd1f510db026b50650e8de04b1e24d))
* safer defaults and operator visibility ([#492](https://github.com/ljcl/intervals-mcp/issues/492)) ([b0c150c](https://github.com/ljcl/intervals-mcp/commit/b0c150cf42d05abaee1d6c0d75eb5d05e1c375c8))
* **server:** gzip large answers, server icon, elicitation telemetry ([#426](https://github.com/ljcl/intervals-mcp/issues/426)) ([#495](https://github.com/ljcl/intervals-mcp/issues/495)) ([b098f0f](https://github.com/ljcl/intervals-mcp/commit/b098f0fa979e74258aaa8db8c1be4c41b19527a9))
* **server:** use corrected elevation when the activity has it ([#505](https://github.com/ljcl/intervals-mcp/issues/505)) ([87a36c1](https://github.com/ljcl/intervals-mcp/commit/87a36c18f9e2560a7f98c9efb3d3ce62f601a47a))


### Bug Fixes

* **deps:** bump node from `e4db4c9` to `5adad64` in /apps/server ([#496](https://github.com/ljcl/intervals-mcp/issues/496)) ([99c4ef0](https://github.com/ljcl/intervals-mcp/commit/99c4ef05a117f987175d82cbd9bc4e3112d4dbce))
* **deps:** bump the production-minor-patch group with 2 updates ([#500](https://github.com/ljcl/intervals-mcp/issues/500)) ([b75f325](https://github.com/ljcl/intervals-mcp/commit/b75f3257db5d530f27de87d5fe9c660c873830e1))

## [2.19.0](https://github.com/ljcl/intervals-mcp/compare/v2.18.0...v2.19.0) (2026-11-10)


### Features

* **activities:** report calories burned, per activity and in totals ([#484](https://github.com/ljcl/intervals-mcp/issues/484)) ([420193f](https://github.com/ljcl/intervals-mcp/commit/420193facf821c125764561bdba9e8235b67c52d))
* **athlete-stats:** totals for any date range, with the longest run ([#483](https://github.com/ljcl/intervals-mcp/issues/483)) ([0f22a7f](https://github.com/ljcl/intervals-mcp/commit/0f22a7f6aee965ca89a5ad8ff7b736ca1d776960))
* **best-efforts:** progression shows how each best and critical speed moved by month, quarter or year ([#478](https://github.com/ljcl/intervals-mcp/issues/478)) ([2086e1c](https://github.com/ljcl/intervals-mcp/commit/2086e1ca16777100b49d0c3549554a28d46703b6))
* **best-efforts:** swim bests with pace per 100 m ([#486](https://github.com/ljcl/intervals-mcp/issues/486)) ([8fce341](https://github.com/ljcl/intervals-mcp/commit/8fce341f191d67765d3638295c96a0574af737b5))
* **best-efforts:** the mile, 3 km, 15 km and 10 mile, and grade-adjusted bests ([#485](https://github.com/ljcl/intervals-mcp/issues/485)) ([1afd8b7](https://github.com/ljcl/intervals-mcp/commit/1afd8b78653e71cb6db5294a040d7f6a34922a33))
* **compare-activities:** sameRoute lists earlier runs on the same route and compares with the latest ([#479](https://github.com/ljcl/intervals-mcp/issues/479)) ([e17fb49](https://github.com/ljcl/intervals-mcp/commit/e17fb491033a8f5f85464895685ce6554f9132d2))
* **list-activities:** name each session's interval structure ([#487](https://github.com/ljcl/intervals-mcp/issues/487)) ([03a652e](https://github.com/ljcl/intervals-mcp/commit/03a652e5a830af7eda883f5a06cb0d43b536026b))
* **route-map:** the route suggestions card shows what its text says ([#475](https://github.com/ljcl/intervals-mcp/issues/475)) ([11e8c8c](https://github.com/ljcl/intervals-mcp/commit/11e8c8c4d9580a268e58d06504dc9b7d1a9b6be7))
* **routes:** easier corridor saving, scored directions and stitched sections ([#455](https://github.com/ljcl/intervals-mcp/issues/455)) ([d6a4443](https://github.com/ljcl/intervals-mcp/commit/d6a4443825b3453b267ee7c9ae498d3dc8aabb4f))
* **routes:** join past loops for plans no past run fits ([#476](https://github.com/ljcl/intervals-mcp/issues/476)) ([1974446](https://github.com/ljcl/intervals-mcp/commit/1974446158bbc959fcf2a960f4b95e4ee28fd823))
* **routes:** list-corridors puts the most-run stretches first, cut at saved corridors ([#474](https://github.com/ljcl/intervals-mcp/issues/474)) ([a2998d4](https://github.com/ljcl/intervals-mcp/commit/a2998d42422323f650d4a38585ad55e080eb57b3))
* **routes:** out-and-backs along past runs when no past run fits the distance ([#473](https://github.com/ljcl/intervals-mcp/issues/473)) ([f4733ff](https://github.com/ljcl/intervals-mcp/commit/f4733ff1a26d77337e08ce3a8a2ccd36afed23db))
* **training-load:** weekly efficiency factor shows whether easy pace at the same HR is improving ([#477](https://github.com/ljcl/intervals-mcp/issues/477)) ([9f0ea28](https://github.com/ljcl/intervals-mcp/commit/9f0ea28c165bdadd050ced328c3b58a97585694b))
* **wellness-trend:** view-wellness charts HRV, resting HR and sleep ([#480](https://github.com/ljcl/intervals-mcp/issues/480)) ([72600df](https://github.com/ljcl/intervals-mcp/commit/72600dfaba33dc95a9e113143fcb7c8c25de8c57))
* **wellness:** report VO2max and steps when synced ([#488](https://github.com/ljcl/intervals-mcp/issues/488)) ([b2f7705](https://github.com/ljcl/intervals-mcp/commit/b2f770531a85fb5602f1a3add59ad39b6ef9db0d))


### Bug Fixes

* **fitness-trend:** calendarPlan alone projects 14 days ([#482](https://github.com/ljcl/intervals-mcp/issues/482)) ([cc5acd3](https://github.com/ljcl/intervals-mcp/commit/cc5acd3866cc1449718834ccb5333fcb1f089fbe))
* **routes:** order via routes near the distance before far-off past runs ([#470](https://github.com/ljcl/intervals-mcp/issues/470)) ([6659bd3](https://github.com/ljcl/intervals-mcp/commit/6659bd3a66f92738e2efaf89d9ec051dadf4cea5))
* **routes:** plan the next run when today's planned run is already done ([#464](https://github.com/ljcl/intervals-mcp/issues/464)) ([05d0d16](https://github.com/ljcl/intervals-mcp/commit/05d0d16cf5991626da96ee6529b1309a8a5356b2))
* **routes:** rate an out-and-back by the leg actually run ([#467](https://github.com/ljcl/intervals-mcp/issues/467)) ([68dd158](https://github.com/ljcl/intervals-mcp/commit/68dd1585eaa6bad7375a0e319e8510758243dbde))
* **routes:** report a stream rate limit or outage instead of counting runs without GPS ([#466](https://github.com/ljcl/intervals-mcp/issues/466)) ([4fa8456](https://github.com/ljcl/intervals-mcp/commit/4fa845617bb2f3ee3b23df31c8d8ce3dfa35a93f))
* **routes:** warn when a planned run's name gives another distance ([#468](https://github.com/ljcl/intervals-mcp/issues/468)) ([b1d74f3](https://github.com/ljcl/intervals-mcp/commit/b1d74f32b56bb041832abfb59ef067c2b7647342))
* **routes:** warn when a start or end matched only a coarse place ([#471](https://github.com/ljcl/intervals-mcp/issues/471)) ([4f73c61](https://github.com/ljcl/intervals-mcp/commit/4f73c6132e54445d238fd294468dfb5d8c63815d))
* **routes:** warn when no route offered fits the asked terrain ([#469](https://github.com/ljcl/intervals-mcp/issues/469)) ([c85dff1](https://github.com/ljcl/intervals-mcp/commit/c85dff181094843a7a1e8808af86901969ddefb6))

## [2.18.0](https://github.com/ljcl/intervals-mcp/compare/v2.17.1...v2.18.0) (2026-11-08)


### Features

* **routes:** saved running corridors as vias and stitch pieces ([#450](https://github.com/ljcl/intervals-mcp/issues/450)) ([a0f2cc0](https://github.com/ljcl/intervals-mcp/commit/a0f2cc0327a8d3a08dd981e1000638c62db3ca30))
* **routes:** score route suggestions 0-100 and order by score ([#448](https://github.com/ljcl/intervals-mcp/issues/448)) ([f11ee35](https://github.com/ljcl/intervals-mcp/commit/f11ee350b08789a4783ceeff6409c0689b04b557))


### Bug Fixes

* **deps:** bump @modelcontextprotocol/ext-apps from 2.0.3 to 2.0.4 in the production-minor-patch group ([#453](https://github.com/ljcl/intervals-mcp/issues/453)) ([b4c8a7f](https://github.com/ljcl/intervals-mcp/commit/b4c8a7f938e3b9690eca64732db55c5f578864e9))

## [2.17.1](https://github.com/ljcl/intervals-mcp/compare/v2.17.0...v2.17.1) (2026-11-08)


### Bug Fixes

* **routes:** refuse a via missing words of its name and pass named parks at their edge ([#446](https://github.com/ljcl/intervals-mcp/issues/446)) ([9856921](https://github.com/ljcl/intervals-mcp/commit/9856921e82816b9093a8c059a90f763729403b6d))

## [2.17.0](https://github.com/ljcl/intervals-mcp/compare/v2.16.0...v2.17.0) (2026-11-08)


### Features

* **routes:** measure stored routes against the local OpenStreetMap index ([#445](https://github.com/ljcl/intervals-mcp/issues/445)) ([3298bfd](https://github.com/ljcl/intervals-mcp/commit/3298bfd7f9249bcd3b1677b029205c6fc1b72403))
* **routes:** rank route suggestions from a local OpenStreetMap index ([#443](https://github.com/ljcl/intervals-mcp/issues/443)) ([5fb91d0](https://github.com/ljcl/intervals-mcp/commit/5fb91d0bbc4ac7c6007ae4115180603948d3a291))

## [2.16.0](https://github.com/ljcl/intervals-mcp/compare/v2.15.2...v2.16.0) (2026-11-07)


### Features

* stitch via routes from the athlete's own runs and refuse suburb-level vias ([#441](https://github.com/ljcl/intervals-mcp/issues/441)) ([a53f9a7](https://github.com/ljcl/intervals-mcp/commit/a53f9a7a61d0611e1e80ed0820f010829b163870))

## [2.15.2](https://github.com/ljcl/intervals-mcp/compare/v2.15.1...v2.15.2) (2026-11-07)


### Bug Fixes

* keep section notes out of stored route warnings ([#439](https://github.com/ljcl/intervals-mcp/issues/439)) ([fb23062](https://github.com/ljcl/intervals-mcp/commit/fb230625af69dc4853f5541c4a580247a3422f08))

## [2.15.1](https://github.com/ljcl/intervals-mcp/compare/v2.15.0...v2.15.1) (2026-11-06)


### Bug Fixes

* snap through re-checks, caps and merges vias, and vias keep what was asked ([#437](https://github.com/ljcl/intervals-mcp/issues/437)) ([703110b](https://github.com/ljcl/intervals-mcp/commit/703110b8d15db91ff357b93cc80b53a0666ed9a8))

## [2.15.0](https://github.com/ljcl/intervals-mcp/compare/v2.14.1...v2.15.0) (2026-11-06)


### Features

* via match and snap details, dead-end warnings and snap through for stored routes ([#435](https://github.com/ljcl/intervals-mcp/issues/435)) ([e98db49](https://github.com/ljcl/intervals-mcp/commit/e98db4947b2dfcea81b40a872877d70d54985a15))

## [2.14.1](https://github.com/ljcl/intervals-mcp/compare/v2.14.0...v2.14.1) (2026-11-06)


### Bug Fixes

* route builder follow-ups after stitch-route ([#433](https://github.com/ljcl/intervals-mcp/issues/433)) ([08bbd72](https://github.com/ljcl/intervals-mcp/commit/08bbd72e7ab7f155ad46c9334f76cbcbd2c7b549))

## [2.14.0](https://github.com/ljcl/intervals-mcp/compare/v2.13.1...v2.14.0) (2026-11-06)


### Features

* stored routes with stitch-route, amend-route and export-route ([#431](https://github.com/ljcl/intervals-mcp/issues/431)) ([5721c7c](https://github.com/ljcl/intervals-mcp/commit/5721c7cf63e5e4f9f69d1a112697cba52bad6601))

## [2.13.1](https://github.com/ljcl/intervals-mcp/compare/v2.13.0...v2.13.1) (2026-11-06)


### Bug Fixes

* read a via list sent as text and keep via past runs on any terrain ([#429](https://github.com/ljcl/intervals-mcp/issues/429)) ([0df1d87](https://github.com/ljcl/intervals-mcp/commit/0df1d877bcbdbc0f7093d68882745098143c5a78))

## [2.13.0](https://github.com/ljcl/intervals-mcp/compare/v2.12.0...v2.13.0) (2026-11-06)


### Features

* fit via routes to the target distance ([#427](https://github.com/ljcl/intervals-mcp/issues/427)) ([da556dc](https://github.com/ljcl/intervals-mcp/commit/da556dc81e4396a436530d6ed330c61a4a007da7))

## [2.12.0](https://github.com/ljcl/intervals-mcp/compare/v2.11.0...v2.12.0) (2026-11-03)


### Features

* suggest where to run planned runs ([#383](https://github.com/ljcl/intervals-mcp/issues/383)) ([bdb41b5](https://github.com/ljcl/intervals-mcp/commit/bdb41b538c20efd305e1218db8169eea096fb20e))


### Bug Fixes

* skip the total-only period in the get-athlete-stats live check ([#384](https://github.com/ljcl/intervals-mcp/issues/384)) ([a29646f](https://github.com/ljcl/intervals-mcp/commit/a29646fd37824e4c3bfbb251ad02143ea7adc5c1))

## [2.11.0](https://github.com/ljcl/intervals-mcp/compare/v2.10.0...v2.11.0) (2026-11-02)


### Features

* follow the host's dark theme on the route-map basemap ([#380](https://github.com/ljcl/intervals-mcp/issues/380)) ([3624c08](https://github.com/ljcl/intervals-mcp/commit/3624c080bba076df5f078773db2105ab6b093cf6))
* log how many intervals.icu requests each tool call made ([#372](https://github.com/ljcl/intervals-mcp/issues/372)) ([d94f04a](https://github.com/ljcl/intervals-mcp/commit/d94f04a6719e2ea9208c9f214b76d4738f5c9ec8))


### Bug Fixes

* announce the error retry as a plain button ([#377](https://github.com/ljcl/intervals-mcp/issues/377)) ([ec9af19](https://github.com/ljcl/intervals-mcp/commit/ec9af19e3b51389d1b2f3cc9f2351ba6b8a1870f))
* bring the cadence, altitude and overlay chart colours to 3:1 contrast ([#378](https://github.com/ljcl/intervals-mcp/issues/378)) ([38eb303](https://github.com/ljcl/intervals-mcp/commit/38eb3039a617c4ff5f0e1e07de73580e24229366))
* log oversized bodies as 413 and stop flagging the app loader's GET ([#373](https://github.com/ljcl/intervals-mcp/issues/373)) ([897c8d8](https://github.com/ljcl/intervals-mcp/commit/897c8d8b0a5ada77a748130ee14b5e3a74b5fc99))
* report cadence-trends listing progress ([#371](https://github.com/ljcl/intervals-mcp/issues/371)) ([2bf5fac](https://github.com/ljcl/intervals-mcp/commit/2bf5facb6df8793ead6dcc0a798e6b7d26a2c435))
* say when cadence-trends could not read the Run sport settings ([#379](https://github.com/ljcl/intervals-mcp/issues/379)) ([3e3462d](https://github.com/ljcl/intervals-mcp/commit/3e3462d4e5f611470bdb8ee929d3aeedf14c9437))
* show speed, swim pace and the weather note on the compare card ([#376](https://github.com/ljcl/intervals-mcp/issues/376)) ([56d229d](https://github.com/ljcl/intervals-mcp/commit/56d229d79988f8a7025f05cd82d289751e0ce92e))


### Performance Improvements

* list activity windows of up to 366 days in one request ([#369](https://github.com/ljcl/intervals-mcp/issues/369)) ([eb7d569](https://github.com/ljcl/intervals-mcp/commit/eb7d56918614e1631a77f98d9cae2222e760e061))
* read each activity record once, always with its intervals ([#370](https://github.com/ljcl/intervals-mcp/issues/370)) ([8ddfceb](https://github.com/ljcl/intervals-mcp/commit/8ddfceb3ba42eb5a8a5342f353641f8cc120a1b7))

## [2.10.0](https://github.com/ljcl/intervals-mcp/compare/v2.9.3...v2.10.0) (2026-11-01)


### Features

* **activity-zones:** show pace zone time in get-activity-zones and the zones app ([#364](https://github.com/ljcl/intervals-mcp/issues/364)) ([8bf454a](https://github.com/ljcl/intervals-mcp/commit/8bf454a3c46e9e9b9b2064c138dfa8f6f9aeb9b6))
* **athlete-stats:** compare the year to date with the same dates last year ([#362](https://github.com/ljcl/intervals-mcp/issues/362)) ([bf376b0](https://github.com/ljcl/intervals-mcp/commit/bf376b057a096f7a61c59b6b6d5685586194d5ed))
* **fitness-trend:** project form from the intervals.icu calendar plan ([#360](https://github.com/ljcl/intervals-mcp/issues/360)) ([b86d6c3](https://github.com/ljcl/intervals-mcp/commit/b86d6c380164abba52f3120074db553f4c06199a))
* **training-load:** weekly HR zone split and long run per week ([#361](https://github.com/ljcl/intervals-mcp/issues/361)) ([460f85c](https://github.com/ljcl/intervals-mcp/commit/460f85c9dd34fc73be1d7a60baf0e31633fd0f7d))
* **wellness:** read a long get-wellness range as weekly averages ([#363](https://github.com/ljcl/intervals-mcp/issues/363)) ([56194f9](https://github.com/ljcl/intervals-mcp/commit/56194f998db8571bdceeed6c622014d2719ce824))


### Bug Fixes

* **deps:** bump maplibre-gl from 6.15.0 to 6.16.0 in the production-minor-patch group ([#367](https://github.com/ljcl/intervals-mcp/issues/367)) ([ba6a6f0](https://github.com/ljcl/intervals-mcp/commit/ba6a6f074d9bb752801ffcae1bbab2f28532769c))
* **prompts:** ask get-training-load for the volume-spike warning it gives ([#358](https://github.com/ljcl/intervals-mcp/issues/358)) ([86d5ae6](https://github.com/ljcl/intervals-mcp/commit/86d5ae63653b23abfb4486631cf39d5c9a4c247f))
* **tools:** keep wellness range text and lap lists inside the response budget ([#357](https://github.com/ljcl/intervals-mcp/issues/357)) ([6527373](https://github.com/ljcl/intervals-mcp/commit/652737378e9c1afd6636a840cc6f13b459e7d991))
* **wellness:** refuse dates after today in get-wellness ([#356](https://github.com/ljcl/intervals-mcp/issues/356)) ([c336867](https://github.com/ljcl/intervals-mcp/commit/c3368672235b1cba82f4588923aa19f69c39334f))

## [2.9.3](https://github.com/ljcl/intervals-mcp/compare/v2.9.2...v2.9.3) (2026-10-31)


### Bug Fixes

* compute split and climb GAP on the distance and moving time pace uses ([#344](https://github.com/ljcl/intervals-mcp/issues/344)) ([80d838a](https://github.com/ljcl/intervals-mcp/commit/80d838a0dd45c2ae7ffa04b9115b9bdb15c81390))
* keep running models out of ride and swim analysis ([#346](https://github.com/ljcl/intervals-mcp/issues/346)) ([8d2066b](https://github.com/ljcl/intervals-mcp/commit/8d2066b9d6a54662a5519998c5118fec9ae84c96))
* leave the cool-down out of computed aerobic decoupling ([#342](https://github.com/ljcl/intervals-mcp/issues/342)) ([6f30028](https://github.com/ljcl/intervals-mcp/commit/6f30028bec5d2fe288f66b7b5fb4413f95c1b408))
* leave the warm-up km out of the per-km drift fit ([#345](https://github.com/ljcl/intervals-mcp/issues/345)) ([f047e4f](https://github.com/ljcl/intervals-mcp/commit/f047e4fea53910bf6dad4c43848d438bbef910ab))
* read a half or marathon goal written as H:MM as hours ([#347](https://github.com/ljcl/intervals-mcp/issues/347)) ([6df8213](https://github.com/ljcl/intervals-mcp/commit/6df8213fb00174da7929011753b723d63c40ffc4))
* take GAP grade from the altitude the splits and climbs report ([#343](https://github.com/ljcl/intervals-mcp/issues/343)) ([f7a3d5f](https://github.com/ljcl/intervals-mcp/commit/f7a3d5fcd2753771b1a1436a5872d6fc88d774c9))

## [2.9.2](https://github.com/ljcl/intervals-mcp/compare/v2.9.1...v2.9.2) (2026-10-27)


### Bug Fixes

* cap /mcp request bodies at 4 MiB ([#281](https://github.com/ljcl/intervals-mcp/issues/281)) ([68cfeaf](https://github.com/ljcl/intervals-mcp/commit/68cfeafedfc7225bb3c968cb465a05c2a83a31db))
* close six correctness and safety gaps from the audit ([#278](https://github.com/ljcl/intervals-mcp/issues/278)) ([f89378e](https://github.com/ljcl/intervals-mcp/commit/f89378eec72d843d4b66692a3723f9c5d7fb8651))
* honour a Retry-After header sent as an HTTP date ([#290](https://github.com/ljcl/intervals-mcp/issues/290)) ([b851e46](https://github.com/ljcl/intervals-mcp/commit/b851e46a4fc8b236a8ab9ac7e1d2277774856185))
* keep the activity chart smoothed after it narrows to mobile ([#283](https://github.com/ljcl/intervals-mcp/issues/283)) ([f987141](https://github.com/ljcl/intervals-mcp/commit/f987141c6e2b97b8b8804d03d88b0c8d05ce4f91))
* label the best-efforts 90d and 1y windows from the curve's first day ([#291](https://github.com/ljcl/intervals-mcp/issues/291)) ([8525be0](https://github.com/ljcl/intervals-mcp/commit/8525be0f27164c42e9f52cb4293ff27fca7f0d8d))
* leave the pace phrase out of interval fade text when the drift is 0% ([#288](https://github.com/ljcl/intervals-mcp/issues/288)) ([5f37231](https://github.com/ljcl/intervals-mcp/commit/5f372312f8b608826532b77a5bb6512a6a29ad88))
* reject a 0:00 goal time instead of silently dropping the target plan ([#289](https://github.com/ljcl/intervals-mcp/issues/289)) ([5f97585](https://github.com/ljcl/intervals-mcp/commit/5f9758551fa61b962a42bbbcff57afe8aac47545))
* split the cadence-trends Trend halves by whole days ([#292](https://github.com/ljcl/intervals-mcp/issues/292)) ([443d206](https://github.com/ljcl/intervals-mcp/commit/443d206a050a7726471f7d952871d1d1c0f29a4a))
* treat inherited names like constructor as unknown tools ([#280](https://github.com/ljcl/intervals-mcp/issues/280)) ([91ce86f](https://github.com/ljcl/intervals-mcp/commit/91ce86fc5a7a0889763e72d1686be7f44e2570fb))


### Performance Improvements

* smooth each cadence-trends overlay stream once ([#293](https://github.com/ljcl/intervals-mcp/issues/293)) ([9459554](https://github.com/ljcl/intervals-mcp/commit/94595542ef307d51330316ef44726b978ce844f8))

## [2.9.1](https://github.com/ljcl/intervals-mcp/compare/v2.9.0...v2.9.1) (2026-10-27)


### Bug Fixes

* add up two planned loads on the same date ([#243](https://github.com/ljcl/intervals-mcp/issues/243)) ([4f154f3](https://github.com/ljcl/intervals-mcp/commit/4f154f32aa00ec03af8103e0b7a3acd1e5c62fd1))
* count a sample's full gap as moving time in the hill, interval and aerobic tools ([#242](https://github.com/ljcl/intervals-mcp/issues/242)) ([910d2f1](https://github.com/ljcl/intervals-mcp/commit/910d2f13aa7ea0feb8d690d6569552ba843b4e2e))
* give the route-map pace legend a real pace at its slow end on runs with stops ([#253](https://github.com/ljcl/intervals-mcp/issues/253)) ([a19e0de](https://github.com/ljcl/intervals-mcp/commit/a19e0de5db800a6182d4ac273cf4a03512dc3141))
* give view-route-map no running hill twin on non-pace sports ([#249](https://github.com/ljcl/intervals-mcp/issues/249)) ([f169955](https://github.com/ljcl/intervals-mcp/commit/f16995554093c6ef613c79f31a6beeb021c370a5))
* hold get-activity-laps and get-running-summary laps to the response budget ([#250](https://github.com/ljcl/intervals-mcp/issues/250)) ([880574e](https://github.com/ljcl/intervals-mcp/commit/880574e7949edba662358e0d111711aaaf524545))
* keep nameContains in the list-activities paging hint ([#248](https://github.com/ljcl/intervals-mcp/issues/248)) ([984fc47](https://github.com/ljcl/intervals-mcp/commit/984fc472b63739affb38392359e48c6dee7d9484))
* label swim laps with their wire distance in the activity chart ([#252](https://github.com/ljcl/intervals-mcp/issues/252)) ([b24aca6](https://github.com/ljcl/intervals-mcp/commit/b24aca60d36b0282ae892379313e65ed893d90df))
* let the latest useServerToolData call win over an out-of-order response ([#255](https://github.com/ljcl/intervals-mcp/issues/255)) ([73035e6](https://github.com/ljcl/intervals-mcp/commit/73035e63ac5cb74fce0e1f9e64d0d7435783e7bf))
* read MM:SS goal times of 60 minutes or more in get-race-prediction ([#244](https://github.com/ljcl/intervals-mcp/issues/244)) ([458285a](https://github.com/ljcl/intervals-mcp/commit/458285aa2a2449b12c555b1aba3709ca024dfc9f))
* read the 7 days before the window for the ramp flag and ctl_7d_delta ([#246](https://github.com/ljcl/intervals-mcp/issues/246)) ([f3bddb2](https://github.com/ljcl/intervals-mcp/commit/f3bddb21e91ce7ae7da7ec14d32a11444de5f989))
* read the server's argument aliases in the training-load and fitness-trend apps ([#254](https://github.com/ljcl/intervals-mcp/issues/254)) ([cf23c43](https://github.com/ljcl/intervals-mcp/commit/cf23c43f9713458702d30ed2fcf88ad3e8a73ba5))
* show no cadence trend when one half of the window has no runs ([#251](https://github.com/ljcl/intervals-mcp/issues/251)) ([1c99807](https://github.com/ljcl/intervals-mcp/commit/1c99807c666cf071b9106628aa7bb9ea42891fe8))
* skip an undated pace-curve effort in get-race-prediction ([#245](https://github.com/ljcl/intervals-mcp/issues/245)) ([9270820](https://github.com/ljcl/intervals-mcp/commit/9270820f9b3e2cbfb917b9c90356e96a691d5c30))
* solve the taper over the last 28 days so long plans reach the target ([#241](https://github.com/ljcl/intervals-mcp/issues/241)) ([14d32f0](https://github.com/ljcl/intervals-mcp/commit/14d32f07cf35be4ebdbdf4a20d5c5b1078a84068))


### Performance Improvements

* run the view twin first so a view loads its data once ([#257](https://github.com/ljcl/intervals-mcp/issues/257)) ([fcf910b](https://github.com/ljcl/intervals-mcp/commit/fcf910b9a2eb6f6abe831c08e7ab229295db69af))

## [2.9.0](https://github.com/ljcl/intervals-mcp/compare/v2.8.1...v2.9.0) (2026-10-27)


### Features

* accept endDate and asOf as spellings of newest ([#212](https://github.com/ljcl/intervals-mcp/issues/212)) ([6c3751e](https://github.com/ljcl/intervals-mcp/commit/6c3751e09a32991c4464c73cbdb79e9930e21c68))
* log wellness and manage gear from the chat (update-wellness, update-gear) ([#210](https://github.com/ljcl/intervals-mcp/issues/210)) ([03aae2a](https://github.com/ljcl/intervals-mcp/commit/03aae2ab5def002b768258841b147a633d56adf4))


### Bug Fixes

* confirm a same-day gear reminder reset, and record the live gear write check ([#216](https://github.com/ljcl/intervals-mcp/issues/216)) ([0927cee](https://github.com/ljcl/intervals-mcp/commit/0927cee16095d465bcdb4cc8b2213c8a44852c44))
* label a swim's stroke rate as strokes/min and report SWOLF ([#214](https://github.com/ljcl/intervals-mcp/issues/214)) ([ca507c9](https://github.com/ljcl/intervals-mcp/commit/ca507c9349f649d5b31abfe7520f9ec6038b4baa))
* label swim cadence strokes/min in the activity-chart and compare apps ([#215](https://github.com/ljcl/intervals-mcp/issues/215)) ([7477cea](https://github.com/ljcl/intervals-mcp/commit/7477ceab0c7be541c36516c4d5657069a40721be))

## [2.8.1](https://github.com/ljcl/intervals-mcp/compare/v2.8.0...v2.8.1) (2026-10-26)


### Bug Fixes

* **deps:** bump Bun to 1.4.3, vitest to 5.0.5 and happy-dom to 21.0.4 ([#207](https://github.com/ljcl/intervals-mcp/issues/207)) ([42af417](https://github.com/ljcl/intervals-mcp/commit/42af4175c7c5e9064b5a097873213799dc46b6bf))
* **deps:** bump node from `8ec5d75` to `173f125` in /apps/server ([#185](https://github.com/ljcl/intervals-mcp/issues/185)) ([f8116b6](https://github.com/ljcl/intervals-mcp/commit/f8116b62d04fad8966a186e304141417f44e5743))
* **deps:** bump the production-minor-patch group across 1 directory with 7 updates ([#197](https://github.com/ljcl/intervals-mcp/issues/197)) ([91d5315](https://github.com/ljcl/intervals-mcp/commit/91d53152c472fcf8091b71146e040c05143f635d))
* **deps:** bump the production-minor-patch group with 3 updates ([#184](https://github.com/ljcl/intervals-mcp/issues/184)) ([cb28bab](https://github.com/ljcl/intervals-mcp/commit/cb28bab848218fe3e1298dbb07fc26c0f0931763))
* show Walk and Hike in km/h in the MCP Apps, as the text tools do ([#206](https://github.com/ljcl/intervals-mcp/issues/206)) ([1a9fef5](https://github.com/ljcl/intervals-mcp/commit/1a9fef5597f9ed594591e338e91deb0b1911b691))

## [2.8.0](https://github.com/ljcl/intervals-mcp/compare/v2.7.0...v2.8.0) (2026-10-10)


### Features

* output schemas that survive a deploy, athlete pace zones in cadence trends ([#181](https://github.com/ljcl/intervals-mcp/issues/181)) ([788ebbd](https://github.com/ljcl/intervals-mcp/commit/788ebbd45aff3cf02ff887f6a0f991790ac41db9))

## [2.7.0](https://github.com/ljcl/intervals-mcp/compare/v2.6.0...v2.7.0) (2026-10-10)


### Features

* weather and per-km drift in run comparisons, data in every view, labelled moving times ([#179](https://github.com/ljcl/intervals-mcp/issues/179)) ([37c040d](https://github.com/ljcl/intervals-mcp/commit/37c040dec1ac83d670ce19d70a0dee9f1cfc0b92))

## [2.6.0](https://github.com/ljcl/intervals-mcp/compare/v2.5.1...v2.6.0) (2026-10-10)


### Features

* give view-* tools' text twin to clients that cannot show MCP Apps ([#176](https://github.com/ljcl/intervals-mcp/issues/176)) ([d2829e3](https://github.com/ljcl/intervals-mcp/commit/d2829e340fccc103740693135a8218574649952b))


### Bug Fixes

* load MCP App charts in claude.ai by serving 2025-era requests read-only ([#178](https://github.com/ljcl/intervals-mcp/issues/178)) ([2cd5ee3](https://github.com/ljcl/intervals-mcp/commit/2cd5ee39df2a624ea6d88c6ab5d2a511421ecdb5))

## [2.5.1](https://github.com/ljcl/intervals-mcp/compare/v2.5.0...v2.5.1) (2026-10-09)


### Bug Fixes

* **deps:** bump MCP SDK to server/client 2.3.1 and ext-apps 2.0.3 ([#170](https://github.com/ljcl/intervals-mcp/issues/170)) ([348885e](https://github.com/ljcl/intervals-mcp/commit/348885e4803aea401f5359c138cf5c61bb0c0604))

## [2.5.0](https://github.com/ljcl/intervals-mcp/compare/v2.4.0...v2.5.0) (2026-10-09)


### Features

* check config at startup, follow the athlete's time zone, stop cancelled calls, and log who called and why (epic [#119](https://github.com/ljcl/intervals-mcp/issues/119)) ([#165](https://github.com/ljcl/intervals-mcp/issues/165)) ([a524918](https://github.com/ljcl/intervals-mcp/commit/a524918bcd42f753b779488dfb3e637d9a453c12)), closes [#56](https://github.com/ljcl/intervals-mcp/issues/56) [#69](https://github.com/ljcl/intervals-mcp/issues/69) [#70](https://github.com/ljcl/intervals-mcp/issues/70) [#71](https://github.com/ljcl/intervals-mcp/issues/71)

## [2.4.0](https://github.com/ljcl/intervals-mcp/compare/v2.3.0...v2.4.0) (2026-10-09)


### Features

* answer more athlete questions (epic [#117](https://github.com/ljcl/intervals-mcp/issues/117)) ([#166](https://github.com/ljcl/intervals-mcp/issues/166)) ([271c90e](https://github.com/ljcl/intervals-mcp/commit/271c90ec7e27557c31e14327324c89e63bc09d91))
* **training-load:** switch between whole-body and run-only scope in the card ([#160](https://github.com/ljcl/intervals-mcp/issues/160)) ([5391601](https://github.com/ljcl/intervals-mcp/commit/53916010e58ddf876b9d7edf48eca6b83e35e2d5))


### Bug Fixes

* **cadence-trends:** day-aligned trend ticks and a time-based rolling average ([#159](https://github.com/ljcl/intervals-mcp/issues/159)) ([d9b426d](https://github.com/ljcl/intervals-mcp/commit/d9b426dad006bd5bd5af235f1d86eafe3b88cc60))
* get-best-efforts reads oldest, newest and days as its window, and replies name ignored arguments ([#155](https://github.com/ljcl/intervals-mcp/issues/155)) ([e38625d](https://github.com/ljcl/intervals-mcp/commit/e38625d1068f2270b88c64ba88b43d00629dc7f5))
* keep server instructions under 1,800 characters for every time zone ([#154](https://github.com/ljcl/intervals-mcp/issues/154)) ([23a33d0](https://github.com/ljcl/intervals-mcp/commit/23a33d0630282c8a91ba5b52b756ef80417721fc))
* **route-map:** keep a set-viewport frame when the basemap fails before load ([#158](https://github.com/ljcl/intervals-mcp/issues/158)) ([95add8f](https://github.com/ljcl/intervals-mcp/commit/95add8f2f95917e2d8cf4f10c73ba0569fca11be))

## [2.3.0](https://github.com/ljcl/intervals-mcp/compare/v2.2.0...v2.3.0) (2026-10-05)


### Features

* accept id "latest" for the most recent run ([#139](https://github.com/ljcl/intervals-mcp/issues/139)) ([103437e](https://github.com/ljcl/intervals-mcp/commit/103437ee0f37aeb7b75f6643c502e3f532574b5c))
* fix the two prompts, add race-readiness, run-debrief and injury-check, and complete prompt arguments ([#137](https://github.com/ljcl/intervals-mcp/issues/137)) ([8d15dcf](https://github.com/ljcl/intervals-mcp/commit/8d15dcf126571c466831217ddf963ff849ebc09b))
* list-activities finds every run type, searches all history, and reports tags and race ([#138](https://github.com/ljcl/intervals-mcp/issues/138)) ([f70513b](https://github.com/ljcl/intervals-mcp/commit/f70513b67e812315b45d04d3758bc1a1133d9b19))
* MCP Apps show the truth and can be driven by the model (epic [#115](https://github.com/ljcl/intervals-mcp/issues/115)) ([#142](https://github.com/ljcl/intervals-mcp/issues/142)) ([f0c42dc](https://github.com/ljcl/intervals-mcp/commit/f0c42dc460a96ffedbfff3bd0e8060ef8a026a55))
* one naming scheme for tool inputs, and pin id "latest" in the apps ([#150](https://github.com/ljcl/intervals-mcp/issues/150)) ([8cd17d6](https://github.com/ljcl/intervals-mcp/commit/8cd17d662a28e3bf5a922f4fb905aa41670747fd))


### Bug Fixes

* accept common spellings of shared inputs, and name the unknown key when a call fails ([#136](https://github.com/ljcl/intervals-mcp/issues/136)) ([83f2627](https://github.com/ljcl/intervals-mcp/commit/83f2627cc583a1c185b27153a47e459119ff8f0f))
* hold every tool response to a size budget, and point truncated text at the call that returns the rest ([#134](https://github.com/ljcl/intervals-mcp/issues/134)) ([27f19a1](https://github.com/ljcl/intervals-mcp/commit/27f19a1c4b3306b9c62e5c244238e54b29fda65c))

## [2.2.0](https://github.com/ljcl/intervals-mcp/compare/v2.1.1...v2.2.0) (2026-10-05)


### Features

* analysis numbers you can trust (epic [#114](https://github.com/ljcl/intervals-mcp/issues/114)) ([#125](https://github.com/ljcl/intervals-mcp/issues/125)) ([8f83650](https://github.com/ljcl/intervals-mcp/commit/8f83650ebb516a2e0b8fb7d8f594e2903762fe23))


### Bug Fixes

* :latest image tag tracks the newest release, not unreleased main ([#120](https://github.com/ljcl/intervals-mcp/issues/120)) ([9d0a5b9](https://github.com/ljcl/intervals-mcp/commit/9d0a5b966e555a6a92d9d75af580962932509150))
* handle Cloudflare errors, body timeouts, quiet progress streams and shutdown drain ([#110](https://github.com/ljcl/intervals-mcp/issues/110)) ([7d56bd1](https://github.com/ljcl/intervals-mcp/commit/7d56bd1ae97e4b382bd71180f5e3cacdfb863f42))
* ship the server as one bundle, without the MCP Apps' build-time dependencies ([#122](https://github.com/ljcl/intervals-mcp/issues/122)) ([6444867](https://github.com/ljcl/intervals-mcp/commit/6444867be1285a12843e9899c7a81f2a45f751ad))

## [2.1.1](https://github.com/ljcl/intervals-mcp/compare/v2.1.0...v2.1.1) (2026-09-27)


### Bug Fixes

* training load counts a layoff that is still going on ([#109](https://github.com/ljcl/intervals-mcp/issues/109)) ([8d93dd8](https://github.com/ljcl/intervals-mcp/commit/8d93dd8477abebeaa37cab7458f7516840eef855))
* training load counts whole weeks, and the chart and text tool give the same warnings ([#107](https://github.com/ljcl/intervals-mcp/issues/107)) ([7649df2](https://github.com/ljcl/intervals-mcp/commit/7649df215a38317cedeb6f07db9c83bf55576916))

## [2.1.0](https://github.com/ljcl/intervals-mcp/compare/v2.0.0...v2.1.0) (2026-09-26)


### Features

* send server instructions and display titles to every host ([#96](https://github.com/ljcl/intervals-mcp/issues/96)) ([d7c54fc](https://github.com/ljcl/intervals-mcp/commit/d7c54fcf1d645863bada8b98deb636d77e82f824))


### Bug Fixes

* activity-zones app shows the local day and why zones are missing ([#102](https://github.com/ljcl/intervals-mcp/issues/102)) ([d6bd178](https://github.com/ljcl/intervals-mcp/commit/d6bd178b827ced388f1c3758911a6704a07dec54))
* adding a note no longer silently erases an activity's description ([#98](https://github.com/ljcl/intervals-mcp/issues/98)) ([ab5a873](https://github.com/ljcl/intervals-mcp/commit/ab5a8730250a068d470c8cab4d7d41129cb2c2ec))
* clearer feel, dynamics, time, HR and error text in tool output ([#104](https://github.com/ljcl/intervals-mcp/issues/104)) ([a5ba837](https://github.com/ljcl/intervals-mcp/commit/a5ba8377d4e7b300ed83f48413e9ee45de9ff8ad))
* compare-activities efficiency is speed per heartbeat, not pace divided by heart rate ([#94](https://github.com/ljcl/intervals-mcp/issues/94)) ([7655601](https://github.com/ljcl/intervals-mcp/commit/765560132a250600341de86dcff1ed06cb57fa72))
* fitness trend shows an error and retry when a scope fails to load ([#103](https://github.com/ljcl/intervals-mcp/issues/103)) ([92ad8cc](https://github.com/ljcl/intervals-mcp/commit/92ad8cc2022e31f4c8a8efd1138fa63bf9b40401))
* fullscreen exit button and mobile layout survive host updates ([#100](https://github.com/ljcl/intervals-mcp/issues/100)) ([401b6b6](https://github.com/ljcl/intervals-mcp/commit/401b6b601776750e96c0231bdb94b4d24d487dd3))
* get-race-prediction counts each run once, not each pace-curve point ([#92](https://github.com/ljcl/intervals-mcp/issues/92)) ([6d87905](https://github.com/ljcl/intervals-mcp/commit/6d879057cff48a1a8de587951a79f69ad6fd0ee4))
* get-wellness shows rMSSD HRV and no longer assumes an Apple Watch ([#97](https://github.com/ljcl/intervals-mcp/issues/97)) ([6c96e79](https://github.com/ljcl/intervals-mcp/commit/6c96e7920d4b86d42ad1bbad55822560f4079674))
* heart-rate dropouts show as gaps, not 0 bpm, in streams and charts ([#101](https://github.com/ljcl/intervals-mcp/issues/101)) ([09ed5a3](https://github.com/ljcl/intervals-mcp/commit/09ed5a3aa1770bad42a8b1450a290019b45f6edc))
* tool descriptions fit Claude Code's limit and name the tool to use instead ([#95](https://github.com/ljcl/intervals-mcp/issues/95)) ([7d03e91](https://github.com/ljcl/intervals-mcp/commit/7d03e911cf2a1b017d9a5a1df6bcdd9f2cb12234))

## [2.0.0](https://github.com/ljcl/intervals-mcp/compare/v1.0.1...v2.0.0) (2026-09-26)


### ⚠ BREAKING CHANGES

* serve only the 2026-07-28 stateless MCP revision ([#36](https://github.com/ljcl/intervals-mcp/issues/36))

### Code Refactoring

* serve only the 2026-07-28 stateless MCP revision ([#36](https://github.com/ljcl/intervals-mcp/issues/36)) ([bcd3051](https://github.com/ljcl/intervals-mcp/commit/bcd3051b0316e71d239dc5bbe7c2529420fc8ae2))

## [1.0.1](https://github.com/ljcl/intervals-mcp/compare/v1.0.0...v1.0.1) (2026-09-26)


### Bug Fixes

* feel scale in update-activity is verified, not assumed ([#34](https://github.com/ljcl/intervals-mcp/issues/34)) ([4f8ba0e](https://github.com/ljcl/intervals-mcp/commit/4f8ba0e2c5cd0417eeab7d8f03756ca85f1e8d9d))

## [1.0.0](https://github.com/ljcl/intervals-mcp/compare/v0.2.0...v1.0.0) (2026-09-26)


### Bug Fixes

* **deps:** ext-apps 2.0, Bun 1.4.2, dotenv 18 and minor updates ([#25](https://github.com/ljcl/intervals-mcp/issues/25)) ([e38e483](https://github.com/ljcl/intervals-mcp/commit/e38e483d09c0852f2d14c4d7b81e3822e23ed61e))
* **docker:** keep tests, fixtures and stories out of the image ([#28](https://github.com/ljcl/intervals-mcp/issues/28)) ([a22e140](https://github.com/ljcl/intervals-mcp/commit/a22e14071460e416cb5cec36bfbd4e3d8df17e35))
* plain punctuation in tool output and descriptions ([#30](https://github.com/ljcl/intervals-mcp/issues/30)) ([af2b9b5](https://github.com/ljcl/intervals-mcp/commit/af2b9b582bce8c8d271c1789bb6a0fd218ee6586))

## [0.2.0](https://github.com/ljcl/intervals-mcp/compare/v0.1.0...v0.2.0) (2026-09-25)


### ⚠ BREAKING CHANGES

* MCP Apps on intervals.icu, dynamics overlays, fitness scope toggle, Strava client removed ([#23](https://github.com/ljcl/intervals-mcp/issues/23))
* port analysis, load, fitness and write tools to intervals.icu ([#21](https://github.com/ljcl/intervals-mcp/issues/21))
* repurpose as intervals-mcp and remove Strava auth, segments and routes ([#19](https://github.com/ljcl/intervals-mcp/issues/19))

### Features

* add intervals.icu client and core read tools ([#20](https://github.com/ljcl/intervals-mcp/issues/20)) ([b342cbe](https://github.com/ljcl/intervals-mcp/commit/b342cbec5fe47d7200702d628eda0de6d8365dff))
* MCP Apps on intervals.icu, dynamics overlays, fitness scope toggle, Strava client removed ([#23](https://github.com/ljcl/intervals-mcp/issues/23)) ([182e325](https://github.com/ljcl/intervals-mcp/commit/182e32514935b2c003d25ac7e06d4274f18c9a18))
* port analysis, load, fitness and write tools to intervals.icu ([#21](https://github.com/ljcl/intervals-mcp/issues/21)) ([584e613](https://github.com/ljcl/intervals-mcp/commit/584e613997ef69f206388acb39fabcd1f4468445))


### Code Refactoring

* repurpose as intervals-mcp and remove Strava auth, segments and routes ([#19](https://github.com/ljcl/intervals-mcp/issues/19)) ([ddd21e9](https://github.com/ljcl/intervals-mcp/commit/ddd21e9a1e3a65292ced230f995d501248c1894e))

## Changelog

intervals-mcp continues from [strava-mcp](https://github.com/ljcl/strava-mcp) 3.0.0. Earlier history lives in that repository's CHANGELOG.
