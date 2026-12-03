#!/usr/bin/env python3
import argparse
import json

from deck_run_state import load_deck, load_jobs, read_json, run_dir_from_target, save_deck, write_json


def backend_contract(args):
    return {
        "backend_id": "openai-compatible-api",
        "tool_name": "editppt image",
        "tool_call": "editppt image generate/edit",
        "model": args.model,
        "requires_openai_api_key": False,
        "mode_policy": "generate-or-edit-per-asset",
        "chroma_key_helper": "editppt image process-sheet",
        "input_context_policy": "pass every visual reference via editppt image edit --image",
        "save_path_policy": "write outputs to the page directory before adding them to the manifest",
        "handoff_rule": "use only the configured image channel and record openai-compatible-api",
    }


def main():
    parser = argparse.ArgumentParser(description="Record the run-level image backend contract.")
    parser.add_argument("run")
    parser.add_argument(
        "--backend-id",
        default="openai-compatible-api",
        choices=["openai-compatible-api", "editppt-image-cli"],
    )
    parser.add_argument("--model", default=None)
    args = parser.parse_args()

    run_dir = run_dir_from_target(args.run)
    deck = load_deck(run_dir)
    contract = backend_contract(args)
    deck["image_backend"] = contract
    save_deck(run_dir, deck)

    jobs = load_jobs(run_dir)
    for page in jobs.get("pages", []):
        if page["status"] != "pending":
            continue
        request_path = run_dir / page["page_request"]
        request = read_json(request_path)
        request["image_backend"] = contract
        write_json(request_path, request)
    print(json.dumps({"image_backend": contract}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
