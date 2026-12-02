-- A change of country or currency takes effect from a date: pay already exported keeps the rules it was
-- classified under. region_history lists each earlier region with the day it stopped ("until"); a workweek
-- that ended before that day is still classified under that region. 0.1.7 recorded no date for a change, so
-- the list starts empty: for those installations a workweek's own exported pay shows the rules it had.
ALTER TABLE l_meta ADD COLUMN region_history TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(region_history) AND json_type(region_history)='array');
