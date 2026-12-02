-- A change of country or currency takes effect from a date: pay already exported keeps the rules it was
-- classified under. region_history lists each earlier region with the day it stopped ("until"); a workweek
-- that ended before that day is still classified under that region. Lanyard had no country before 0.1.7
-- (2 December 2026) and classified every workweek under United States rules, so every existing installation
-- starts with that one earlier region. An unused installation seeded from setup's answers starts with none.
ALTER TABLE l_meta ADD COLUMN region_history TEXT NOT NULL DEFAULT '[{"country":"US","currency":"USD","until":"2026-12-02"}]' CHECK(json_valid(region_history));
