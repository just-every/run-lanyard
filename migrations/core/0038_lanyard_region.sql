-- The company's country and currency. Lanyard's maintained pay rules (federal weekly overtime and the
-- state presets) apply only to a company in the United States; money shows in the company's currency.
-- An installation keeps the US and USD it has always had until setup or its owner says otherwise.
-- region_set records that the owner chose them in Lanyard, after which setup answers no longer change them.
ALTER TABLE l_meta ADD COLUMN country TEXT NOT NULL DEFAULT 'US' CHECK(length(country)=2);
ALTER TABLE l_meta ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD' CHECK(length(currency)=3);
ALTER TABLE l_meta ADD COLUMN region_set INTEGER NOT NULL DEFAULT 0 CHECK(region_set IN (0,1));
