# Open Hoboken Evidence Library

Open Hoboken separates **measured municipal/federal datasets**, **aerial/LiDAR-inferred estimates**, and **community-verified observations**.

Every factual correction or historical note lives as a JSON file in `evidence/records/` with:
- `id`: unique slug
- `place`: street address, block-lot (`bl`), and coordinates
- `observation_date`: ISO date or year of the photographed/documented condition
- `source`: public URL, archive citation, or authorized photograph
- `detail`: concise factual claim
- `limits`: what the source does *not* establish
