CXX ?= g++
CORE = ../../firmware/esp32/lib/milkify_core/src
CXXFLAGS = -std=c++17 -O1 -Wall -Wextra -Werror -I$(CORE) -I.
build/host_tests: test_main.cpp vectors.h $(CORE)/calibration.cpp $(CORE)/job_controller.cpp $(CORE)/calibration.h $(CORE)/job_controller.h
	mkdir -p build
	$(CXX) $(CXXFLAGS) -o $@ test_main.cpp $(CORE)/calibration.cpp $(CORE)/job_controller.cpp -lm
test: build/host_tests
	./build/host_tests
.PHONY: test
