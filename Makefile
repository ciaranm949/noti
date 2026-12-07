.PHONY: build lint install uninstall clean shell-test firefox-test media

build:
	./scripts/build.sh

lint:
	./scripts/lint.sh

install:
	./install.sh

uninstall:
	./install.sh --uninstall

clean:
	rm -rf dist

shell-test:
	./tools/shell-test/run.sh

firefox-test: build
	python3 tools/firefox-test/run.py --extension dist/noti-firefox-extension.zip --certificate "$(CERTIFICATE)" --key "$(KEY)"

media:
	./scripts/capture-media.sh
