# Builds librfcore.so from NTIA ITM (third_party/itm) + rfcore.cpp.
# The ITM sources are Windows-flavoured (backslash includes, __declspec), so they
# are copied into build/ with those two things patched.
ITM      := ../third_party/itm
BUILD    := build
CXX      ?= g++
CXXFLAGS ?= -O3 -march=x86-64-v2 -fPIC -fopenmp -std=c++17 -w
ITM_SRC  := $(wildcard $(ITM)/src/*.cpp)
PATCHED  := $(patsubst $(ITM)/src/%.cpp,$(BUILD)/src/%.cpp,$(ITM_SRC))
HDRS     := $(patsubst $(ITM)/include/%.h,$(BUILD)/include/%.h,$(wildcard $(ITM)/include/*.h))

librfcore.so: rfcore.cpp $(PATCHED) $(HDRS)
	$(CXX) $(CXXFLAGS) -shared -I$(BUILD)/include -o $@ rfcore.cpp $(PATCHED)

$(BUILD)/src/%.cpp: $(ITM)/src/%.cpp
	@mkdir -p $(dir $@)
	sed 's|\.\.\\include\\|../include/|' $< > $@

$(BUILD)/include/%.h: $(ITM)/include/%.h
	@mkdir -p $(dir $@)
	sed 's|__declspec(dllexport)|__attribute__((visibility("default")))|' $< > $@

clean:
	rm -rf $(BUILD) librfcore.so
.PHONY: clean
